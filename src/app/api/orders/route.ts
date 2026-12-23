import { auditStaffMutation } from '@/lib/staffMutation';
import { cashPending, paymentModeLabel } from '@/lib/paymentMode';
import { allowsCoffeeSyrups, coffeeSyrups, syrupPrice } from '@/lib/coffeeSyrups';
import { beginPaymentCheckout, legacyPaymentMethod } from '@/lib/paymentCheckout';
import { customOrderTimestamp } from '@/lib/customOrderDate';
import { deleteOrderResponse } from '@/lib/orderDeletion';
import { after, NextResponse } from 'next/server';
import { MAX_ITEM_QUANTITY, billTotals, manualBillAmounts, menuPrice } from '@/lib/pricing';
import { offerNotes } from '@/lib/offerMetadata';
import { createOrder, getOrderLedger, getOrders, getOrderById, updateOrderStatus, RestrictedOrderEdit, updateOrderDetails, validateTable, getCafeSettings, calculateDistanceMeters, addAuditLog, getMenuItems, getAddons } from '@/lib/store';
import { randomUUID } from 'crypto';
import { type Order, OrderStatus } from '@/lib/types';
import { floorSession, verifyAuthHeaderOrCookie, getTableSessionFromRequest, getTokenFromRequest, verifyToken } from '@/lib/auth';
import { checkRateLimit, getClientIdentifier, rateLimitProfiles } from '@/lib/rateLimit';

async function staffOrdersResponse(orders: Order[]) {
  const pending: Promise<void>[] = [];
  const tickets = [...orders];
  for (const [index, order] of orders.entries()) {
    const lookup = legacyPaymentMethod(order);
    if (lookup) pending.push(lookup.then(method => {
      if (method) tickets[index] = { ...order, gatewayMethod: method };
    }));
  }
  if (pending.length) {
    // A slow gateway must never hold up new tickets. A later poll picks up
    // methods that were still being verified when we returned the board.
    const ready = Promise.all(pending);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), 600); });
    if (await Promise.race([ready, timeout]) === false) after(async () => { await ready; });
    clearTimeout(timer);
  }
  return NextResponse.json(tickets, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    const table = searchParams.get('table');
    const status = searchParams.get('status');
    const all = searchParams.get('all');
    const history = searchParams.get('history');

    // Rate Limiting Protection (prevents database connection exhaustion and spamming)
    const clientKey = getClientIdentifier(request, history === 'true' ? 'orders_history' : 'orders_get');
    const profile = history === 'true' ? rateLimitProfiles.historyQueries : rateLimitProfiles.ordersPolling;
    const rate = checkRateLimit(clientKey, profile.maxRequests, profile.windowMs);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many data requests. Please wait a moment.' },
        { status: 429, headers: { 'Retry-After': String(Math.ceil(rate.resetInMs / 1000)) } }
      );
    }

    // 1. Admin order ledger query: MUST have admin auth
    if (all === 'true') {
      if (!verifyAuthHeaderOrCookie(request, ['admin'])) {
        return NextResponse.json({ error: 'Unauthorized. Admin credentials required.' }, { status: 401 });
      }
      const orders = await getOrderLedger();
      return await staffOrdersResponse(orders);
    }

    // 2. Kitchen order history
    if (history === 'true') {
      if (!verifyAuthHeaderOrCookie(request, ['kitchen', 'admin'])) {
        return NextResponse.json({ error: 'Unauthorized. Kitchen or Admin staff access required.' }, { status: 401 });
      }
      const historyOrders = (await getOrderLedger()).filter(o => o.printedAt || o.isDeleted || o.status === 'served' || o.status === 'cancelled');
      return await staffOrdersResponse(historyOrders);
    }

    // 3. Kitchen Display query (Active orders): MUST have kitchen or admin auth
    if (status === 'active') {
      if (!floorSession(request) && !verifyAuthHeaderOrCookie(request, ['kitchen', 'admin'])) {
        return NextResponse.json({ error: 'Unauthorized. Kitchen staff access required.' }, { status: 401 });
      }
      const activeOrders = await getOrders({ status: 'active' });
      // Keep any incomplete electronic orders out of the display and its new-order chime.
      return await staffOrdersResponse(activeOrders.filter(order => order.isPaid ||
        (!order.settledBy?.startsWith('Razorpay') && paymentModeLabel(order) !== 'UPI')));
    }

    // 3. Customer tracker for single order
    if (id) {
      const order = await getOrderById(id);
      if (!order) {
        return NextResponse.json({ error: 'Order not found' }, { status: 404 });
      }

      // Check if caller is kitchen/admin or customer matching table
      const isStaff = verifyAuthHeaderOrCookie(request, ['kitchen', 'admin']);
      if (!isStaff) {
        const session = getTableSessionFromRequest(request, order.tableNumber);
        if (!session?.sessionId || session.sessionId !== order.sessionId) return NextResponse.json({ error: 'Order not found' }, { status: 404 });
        return NextResponse.json(publicOrder(order));
      }
      return NextResponse.json(order);
    }

    // 4. Table orders query (e.g. for customer re-scan state restoration)
    if (table) {
      const session = getTableSessionFromRequest(request, table);
      const orders = session?.sessionId
        ? await getOrders({ tableNumber: table, sessionId: session.sessionId, status: 'customer' })
        : [];
      return NextResponse.json(orders.map(publicOrder), { headers: { 'Cache-Control': 'private, no-store' } });
    }

    // Default: Return empty if no valid query parameters
    return NextResponse.json([]);
  } catch (error) {
    console.error('API GET /api/orders error:', error);
    return NextResponse.json({ error: 'Failed to fetch orders' }, { status: 500 });
  }
}

export const POST = auditStaffMutation(handlePOST);
async function handlePOST(request: Request) {
  try {
    const clientKey = getClientIdentifier(request, 'orders_post');
    const rate = checkRateLimit(clientKey, rateLimitProfiles.ordersCreate.maxRequests, rateLimitProfiles.ordersCreate.windowMs);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Order submission rate limit reached. Please wait a few seconds before trying again.' },
        { status: 429, headers: { 'Retry-After': String(Math.ceil(rate.resetInMs / 1000)) } }
      );
    }

    const body = await request.json();

    // ── KITCHEN / STAFF / ADMIN CUSTOM BILL (PREVIOUS ORDERS) ──
    if (body.action === 'kitchen_custom_order' || body.action === 'manual_order') {
      if (!verifyAuthHeaderOrCookie(request, ['kitchen', 'admin'])) {
        return NextResponse.json({ error: 'Unauthorized. Kitchen or Admin credentials required.' }, { status: 401 });
      }

      const {
        tableNumber,
        customerName,
        customerPhone,
        customerFlat,
        items,
        specialInstructions,
        createdAt,
        status,
        isPaid,
        staffName,
      } = body;

      if (!items || !Array.isArray(items) || items.length === 0) {
        return NextResponse.json({ error: 'Order must contain at least one dish / item' }, { status: 400 });
      }

      if (customerFlat && customerFlat.trim()) {
        const trimmedFlat = customerFlat.trim();
        const hasDigits = /\d/.test(trimmedFlat);
        const hasLetters = /[a-zA-Z]/.test(trimmedFlat);
        if (!hasDigits || !hasLetters) {
          return NextResponse.json({
            error: 'Invalid Flat Number: Flat number must contain both digits and letters (e.g. 14B or Tower 2 - 14B)',
            code: 'INVALID_FLAT_NUMBER',
          }, { status: 400 });
        }
      }

      const customCreatedAt = customOrderTimestamp(createdAt);
      if (customCreatedAt === null) return NextResponse.json({ error: 'Custom orders must use a valid past or present date and time' }, { status: 400 });
      const customItems = items.map((it: import('@/lib/types').OrderItem) => ({
          id: it.id,
          name: it.name,
          price: Number(it.price) || 0,
          quantity: Math.max(1, Number(it.quantity) || 1),
          selectedSize: it.selectedSize || 'Regular',
          category: it.category || 'General',
          isAddon: Boolean(it.isAddon),
        }));
      if (body.christmasOffer) return NextResponse.json({ error: 'Prices have changed. Refresh the kitchen and review the bill.' }, { status: 409 });
      const amounts = manualBillAmounts(customItems, (await getCafeSettings()).gstPercent, body);
      if (!amounts) return NextResponse.json({ error: 'Review the items and refresh the bill before saving.' }, { status: 409 });
      const order = await createOrder({
        tableNumber: tableNumber || 'Takeaway',
        customerName: customerName ? customerName.trim() : 'Counter Guest',
        customerPhone: customerPhone ? customerPhone.trim() : '',
        customerFlat: customerFlat ? customerFlat.trim() : undefined,
        items: customItems,
        ...amounts,
        specialInstructions: specialInstructions?.trim() || `Custom bill recorded from Kitchen by ${staffName || 'Staff'}`,
        createdAt: customCreatedAt,
        status: status || 'served',
        isPaid: Boolean(isPaid),
        settledBy: isPaid ? (staffName || 'Kitchen Staff') : undefined,
      });

      return NextResponse.json({ success: true, order });
    }

    const {
      tableNumber,
      tableKey,
      sessionId,
      customerName,
      customerPhone,
      customerFlat,
      customerLat,
      customerLng,
      items,
      specialInstructions,
    } = body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ error: 'Order must contain at least one item' }, { status: 400 });
    }

    const settings = await getCafeSettings();

    // 1. Store Status Check
    if (!settings.isOpen) {
      return NextResponse.json({
        error: settings.closedMessage || 'Store is currently closed for customer orders.',
        code: 'STORE_CLOSED',
      }, { status: 403 });
    }

    // 2. Customer Name & Phone Checks
    if (settings.requireCustomerName !== false && (!customerName || !customerName.trim())) {
      return NextResponse.json({ error: 'Customer Name is required' }, { status: 400 });
    }

    let cleanPhone = (customerPhone || '').replace(/\D/g, '');
    if (cleanPhone.length === 12 && cleanPhone.startsWith('91')) {
      cleanPhone = cleanPhone.slice(2);
    }
    if (cleanPhone.length === 11 && cleanPhone.startsWith('0')) {
      cleanPhone = cleanPhone.slice(1);
    }

    if (settings.requireCustomerPhone !== false) {
      if (cleanPhone.length !== 10) {
        return NextResponse.json({ error: 'A valid 10-digit mobile number is required' }, { status: 400 });
      }
    }

    const targetTable = tableNumber ?? 'Takeaway';
    const isTakeaway = ['takeaway', '0'].includes(String(targetTable).toLowerCase());

    const tableSession = getTableSessionFromRequest(request, targetTable);
    if (!tableSession?.sessionId) return NextResponse.json({ error: 'Please scan the menu QR again to restore your session.' }, { status: 403 });
    const idempotencyKey = typeof body.idempotencyKey === 'string' ? body.idempotencyKey.slice(0, 200) : randomUUID();
    const existing = (await getOrders({ sessionId: tableSession.sessionId })).find(o => o.idempotencyKey === idempotencyKey);
    if (existing) return NextResponse.json({ success: true, order: publicOrder(existing), sessionId: tableSession.sessionId });
    // 2b. Mandatory & Strict Flat Number Validation (must contain both digits and letters, e.g. 14B)

    if (customerFlat && customerFlat.trim()) {
      const trimmedFlat = customerFlat.trim();
      const hasDigits = /\d/.test(trimmedFlat);
      const hasLetters = /[a-zA-Z]/.test(trimmedFlat);
      if (!hasDigits || !hasLetters) {
        return NextResponse.json({
          error: 'Invalid Flat Number: Flat number must contain both digits and letters (e.g. 14B or Tower 2 - 14B)',
          code: 'INVALID_FLAT_NUMBER',
        }, { status: 400 });
      }
    }

    // 3. Server-side Menu Validation & Anti-Tampering Price Calculation
    const [menuItems, availableAddons] = await Promise.all([
      getMenuItems(),
      getAddons(),
    ]);

    const validatedItems: { id: string; name: string; price: number; quantity: number; selectedSize?: string; category?: string; isAddon?: boolean }[] = [];

    const quantities = new Map<string, number>();
    for (const it of items) {
      if (!it || typeof it !== 'object' || !it.id) {
        return NextResponse.json({ error: 'Invalid item data in order' }, { status: 400 });
      }
      const rawQty = Number(it.quantity);
      if (!Number.isInteger(rawQty) || rawQty < 1 || rawQty > 50) {
        return NextResponse.json({ error: `Invalid quantity for item "${it.name || it.id}"` }, { status: 400 });
      }

      const regularItem = menuItems.find((m) => m.id === it.id);
      const addonItem = !regularItem ? availableAddons.find((a) => a.id === it.id || `addon_${a.id}` === it.id) : null;

      if (!regularItem && !addonItem) {
        return NextResponse.json({ error: `Dish "${it.name || it.id}" is not on our current menu` }, { status: 400 });
      }

      const itemId = (regularItem || addonItem)!.id;
      const itemQuantity = (quantities.get(itemId) ?? 0) + rawQty;
      if (itemQuantity > MAX_ITEM_QUANTITY) {
        return NextResponse.json({ error: `You can order up to ${MAX_ITEM_QUANTITY} of each item per order.` }, { status: 400 });
      }
      quantities.set(itemId, itemQuantity);

      if (regularItem) {
        if (!regularItem.isAvailable || (typeof regularItem.stock === 'number' && regularItem.stock <= 0)) {
          return NextResponse.json({
            error: `"${regularItem.name}" is currently sold out and cannot be ordered.`,
            code: 'ITEM_SOLD_OUT',
          }, { status: 400 });
        }
        if (typeof regularItem.stock === 'number' && regularItem.stock < itemQuantity) {
          return NextResponse.json({
            error: `Only ${regularItem.stock} portion(s) left of "${regularItem.name}". Please reduce quantity.`,
            code: 'INSUFFICIENT_STOCK',
          }, { status: 400 });
        }
        const size = it.selectedSize || regularItem.sizes[0] || 'Regular';
        if (regularItem.sizes.length && !regularItem.sizes.includes(size)) return NextResponse.json({ error: 'Invalid item size' }, { status: 400 });
        const syrupIds = it.syrupIds ?? [];
        if (!Array.isArray(syrupIds) || syrupIds.length > 3 || new Set(syrupIds).size !== syrupIds.length ||
          (syrupIds.length > 0 && !allowsCoffeeSyrups(regularItem.id)) ||
          syrupIds.some((id: unknown) => !coffeeSyrups.some(s => s.id === id) || !availableAddons.some(a => a.id === id && a.isAvailable))) {
          return NextResponse.json({ error: 'Invalid syrup selection for this coffee' }, { status: 400 });
        }
        const syrupNames = coffeeSyrups.filter(s => syrupIds.includes(s.id)).map(s => s.name);
        const unitPrice = menuPrice(regularItem, size) + syrupIds.length * syrupPrice(regularItem.id);
        validatedItems.push({
          id: regularItem.id,
          name: regularItem.name + (syrupNames.length ? ' — ' + syrupNames.join(' + ') + ' syrup' : ''),
          price: unitPrice,
          quantity: rawQty,
          selectedSize: size,
          category: regularItem.category,
          isAddon: false,
        });
      } else if (addonItem) {
        if (coffeeSyrups.some(s => s.id === addonItem.id)) return NextResponse.json({ error: 'Select syrup on an eligible coffee item' }, { status: 400 });
        if (!addonItem.isAvailable) return NextResponse.json({ error: 'Add-on is sold out' }, { status: 400 });
        const unitPrice = Number(addonItem.price);
        validatedItems.push({
          id: addonItem.id,
          name: addonItem.name,
          price: unitPrice,
          quantity: rawQty,
          category: 'Add-on',
          isAddon: true,
        });
      }
    }

    const { subtotal: serverSubtotal, taxAmount: serverTax, total: serverTotal } = billTotals(validatedItems, settings.gstPercent ?? 5);
    if (body.quotedTotal !== undefined && body.quotedTotal !== serverTotal) {
      return NextResponse.json({ error: 'Prices have changed. Review your updated cart before ordering.' }, { status: 409 });
    }

    // 4. Minimum Order Subtotal Check
    if (settings.minOrderAmount && settings.minOrderAmount > 0 && serverSubtotal < settings.minOrderAmount) {
      return NextResponse.json({
        error: `Minimum order amount is ₹${settings.minOrderAmount}. Current subtotal is ₹${serverSubtotal}.`,
        code: 'MIN_ORDER_AMOUNT_NOT_MET',
      }, { status: 400 });
    }

    // 5. Maximum Items Limit Check
    const totalItemsCount = validatedItems.reduce((sum, it) => sum + it.quantity, 0);
    if (settings.maxItemsPerOrder && totalItemsCount > settings.maxItemsPerOrder) {
      return NextResponse.json({
        error: `Maximum items per order is ${settings.maxItemsPerOrder}. You have ${totalItemsCount} items.`,
        code: 'MAX_ITEMS_EXCEEDED',
      }, { status: 400 });
    }

    // 5. Table QR Key Verification
    const isStrictQR = settings.tableKeyValidationStrict !== false;

    if (isStrictQR && !isTakeaway) {
      const verification = await validateTable(targetTable, tableKey);
      if (!verification.isVerified && !tableSession?.sessionId) {
        return NextResponse.json({
          error: 'Strict Table QR verification required. Please scan the QR code located on your table.',
          code: 'INVALID_TABLE_KEY',
        }, { status: 403 });
      }
    }

    // 6. Geofencing & Testing Bypass Check (Followed by both Dine-In and Takeaway)
    const allowTakeawaySkip = isTakeaway && (settings.allowTakeawayWithoutGeofence === true);
    const testBypassHeader = request.headers.get('x-geofence-bypass');
    const isBypassValid = Boolean(
      settings.geofenceTestBypassCode &&
      testBypassHeader &&
      testBypassHeader === settings.geofenceTestBypassCode
    );

    let distanceMeters: number | undefined = undefined;
    if (typeof customerLat === 'number' && typeof customerLng === 'number') {
      distanceMeters = calculateDistanceMeters(
        customerLat,
        customerLng,
        settings.cafeLatitude || 22.5448,
        settings.cafeLongitude || 88.4000
      );
    }

    if (settings.geofencingEnabled && !allowTakeawaySkip && !isBypassValid) {
      const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || '127.0.0.1';

      if (typeof customerLat !== 'number' || typeof customerLng !== 'number') {
        if (!settings.geofenceDevMode) {
          await addAuditLog({
            actor: 'customer',
            action: 'GEOFENCE_FAILED',
            details: `Order attempt blocked for Table ${targetTable}: Missing GPS coordinates`,
            ipAddress: ip,
          });

          return NextResponse.json({
            error: 'Physical location verification required. Please allow location access to confirm you are at Anassa Cafe & Bakehouse.',
            code: 'GEOFENCE_REQUIRED',
          }, { status: 403 });
        }
      } else {
        const maxRadius = settings.geofenceRadiusMeters || 150;
        if (distanceMeters !== undefined && distanceMeters > maxRadius) {
          if (!settings.geofenceDevMode) {
            await addAuditLog({
              actor: 'customer',
              action: 'GEOFENCE_FAILED',
              details: `Order attempt blocked for Table ${targetTable}: Distance ${distanceMeters}m exceeds limit of ${maxRadius}m`,
              ipAddress: ip,
            });

            return NextResponse.json({
              error: `You must be physically present at Anassa Cafe & Bakehouse to place table orders (Current distance: ${distanceMeters}m).`,
              distanceMeters,
              maxRadius,
              code: 'GEOFENCE_EXCEEDED',
            }, { status: 403 });
          }
        }
      }
    }

    // Generate or preserve session ID
    const effectiveSessionId = tableSession.sessionId;

    // Spam prevention cooldown check
    const cooldownSec = settings.orderCooldownSeconds ?? 10;
    if (cooldownSec > 0) {
      const recentOrders = await getOrders({ sessionId: effectiveSessionId, limit: 1 });
      if (recentOrders.length > 0) {
        const elapsedSec = (Date.now() - recentOrders[0].createdAt) / 1000;
        if (elapsedSec < cooldownSec) {
          const waitTime = Math.ceil(cooldownSec - elapsedSec);
          return NextResponse.json({
            error: `Please wait ${waitTime} second${waitTime > 1 ? 's' : ''} before placing another order.`,
            code: 'ORDER_COOLDOWN',
          }, { status: 429 });
        }
      }
    }

    if (body.paymentMethod !== undefined && !['cash', 'online'].includes(body.paymentMethod)) {
      return NextResponse.json({ error: 'Invalid payment method' }, { status: 400 });
    }
    if (body.paymentMethod === 'cash') {
      const order = await createOrder({
        tableNumber: targetTable, tableKey, sessionId: effectiveSessionId,
        customerName, customerPhone: cleanPhone, customerFlat: customerFlat?.trim() || undefined,
        idempotencyKey, customerLat, customerLng, distanceMeters,
        items: validatedItems, subtotal: serverSubtotal, taxAmount: serverTax, total: serverTotal,
        specialInstructions: ['Payment method: Cash', specialInstructions || ''].filter(Boolean).join('\n'),
        isPaid: false,
      });
      return NextResponse.json({ success: true, order: publicOrder(order) });
    }
    const checkout = await beginPaymentCheckout({
      table_number: String(targetTable),
      table_key: tableKey,
      session_id: effectiveSessionId,
      customer_name: customerName,
      customer_phone: cleanPhone,
      customer_flat: customerFlat?.trim() || null,
      idempotency_key: idempotencyKey,
      customer_lat: customerLat,
      customer_lng: customerLng,
      distance_meters: distanceMeters,
      items: validatedItems,
      subtotal: serverSubtotal,
      tax_amount: serverTax,
      total: serverTotal,
      special_instructions: offerNotes(specialInstructions || ''),
    });

    return NextResponse.json('order' in checkout ? { ...checkout, order: publicOrder(checkout.order) } : checkout);
  } catch (error) {
    console.error('API POST /api/orders error:', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Failed to start payment' }, { status: 500 });
  }
}

export const PATCH = auditStaffMutation(handlePATCH);
async function handlePATCH(request: Request) {
  // Guard: Advancing order status, settling bill, or editing receipts requires Kitchen Staff or Admin credentials
  const floor = floorSession(request);
  if (!floor && !verifyAuthHeaderOrCookie(request, ['kitchen', 'admin'])) {
    return NextResponse.json({ error: 'Unauthorized. Staff access required.' }, { status: 401 });
  }

  try {
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || '127.0.0.1';
    const userAgent = (request.headers.get('user-agent') || 'Unknown').slice(0, 100);
    const body = await request.json();
    const { id, status, action, updates, staffName } = body;
    if (floor && !['settle_bill','edit_receipt','mark_printed','mark_cash_paid'].includes(action)) return NextResponse.json({error:'Action unavailable'}, {status:403});

    if (!id) {
      return NextResponse.json({ error: 'Order ID is required' }, { status: 400 });
    }

    if (action === 'mark_cash_paid') {
      const kitchen = verifyToken(getTokenFromRequest(request, 'oz_kitchen_token') || '');
      if (kitchen?.role !== 'kitchen') return NextResponse.json({ error: 'Kitchen sign-in required.' }, { status: 403 });
      const order = await getOrderById(id);
      if (!order || order.isDeleted || order.status === 'cancelled') return NextResponse.json({ error: 'Order unavailable.' }, { status: 404 });
      if (paymentModeLabel(order) !== 'Cash') return NextResponse.json({ error: 'Only cash orders can be marked paid here.' }, { status: 409 });
      if (order.isPaid) return NextResponse.json({ success: true, order });
      if (!cashPending(order)) return NextResponse.json({ error: 'This past bill cannot be changed from Kitchen.' }, { status: 409 });
      const actor = kitchen.name || kitchen.email || 'Kitchen Staff';
      const updated = await updateOrderDetails(id, {
        isPaid: true, paidAt: Date.now(), settledBy: actor,
      }, 'kitchen', actor);
      if (!updated?.isPaid) return NextResponse.json({ error: 'Cash payment could not be confirmed.' }, { status: 409 });
      return NextResponse.json({ success: true, order: updated });
    }

    if (action === 'mark_printed') {
      const order = await getOrderById(id);
      if (!order || order.isDeleted || order.status === 'cancelled') return NextResponse.json({ error: 'Order not found' }, { status: 404 });
      if (order.printedAt) return NextResponse.json({ success: true, order });
      const withoutPayment = !!cashPending(order);
      if (withoutPayment && body.confirmWithoutPayment !== true) {
        return NextResponse.json({ error: 'Cash payment has not been recorded. Check payment before confirming printing.' }, { status: 409 });
      }
      const token = getTokenFromRequest(request, 'oz_kitchen_token') || getTokenFromRequest(request, 'oz_admin_token');
      const actorName = (token && verifyToken(token)?.name) || 'Kitchen Staff';
      const updated = await updateOrderDetails(id, {
        printedAt: Date.now(), printedBy: actorName,
        printedBeforeCashPayment: withoutPayment,
        specialInstructions: [order.specialInstructions, 'Bill printing confirmed by ' + actorName].filter(Boolean).join('\n'),
      }, 'kitchen', actorName);
      await addAuditLog({actor:'kitchen',action:'BILL_PRINTED',details:`Bill ${order.orderNumber} printing confirmed by ${actorName}${withoutPayment ? ' without cash payment' : ''}`,ipAddress:ip,userAgent});
      return NextResponse.json({success:true,order:updated});
    }

    // ── 1. BILL SETTLEMENT (CUSTOMER PAID) ──
    if (action === 'settle_bill') {
      if (!floor && !verifyAuthHeaderOrCookie(request, ['admin'])) return NextResponse.json({ error: 'Floor access required' }, { status: 403 });
      const adminToken = getTokenFromRequest(request, 'oz_admin_token');
      const adminName = (adminToken && verifyToken(adminToken)?.name) || 'Admin';
      const order = await getOrderById(id);
      if (!order) {
        return NextResponse.json({ error: 'Order not found' }, { status: 404 });
      }

      const updated = await updateOrderDetails(
        id,
        {
          isPaid: true,
          paidAt: Date.now(),
          settledBy: adminName,
          ...(!order.isPaid && !order.specialInstructions?.split('\n').includes('Payment method: Cash')
            ? {specialInstructions: ['Payment method: Cash', order.specialInstructions].filter(Boolean).join('\n')}
            : {}),
        },
        'admin',
        adminName
      );

      return NextResponse.json({
        success: true,
        order: updated,
        message: `Order #${order.orderNumber} payment recorded`,
      });
    }

    // ── 2. RECEIPT EDITING BY KITCHEN / STAFF ──
    if (action === 'edit_receipt') {
      if (updates && ['isPaid', 'paidAt', 'settledBy'].some(key => key in updates) && !verifyAuthHeaderOrCookie(request, ['admin'])) return NextResponse.json({ error: 'Only admin can record payment collection' }, { status: 403 });
      const order = await getOrderById(id);
      if (!order) {
        return NextResponse.json({ error: 'Order not found' }, { status: 404 });
      }
      if (!updates || typeof updates !== 'object') {
        return NextResponse.json({ error: 'Valid updates object is required' }, { status: 400 });
      }

      const updated = await updateOrderDetails(
        id,
        updates,
        'kitchen',
        staffName || 'Kitchen Staff',
        !verifyAuthHeaderOrCookie(request, ['admin'])
      );

      return NextResponse.json({
        success: true,
        order: updated,
        message: `Receipt #${order.orderNumber} updated successfully by Kitchen`,
      });
    }

    // ── 3. ADVANCE ORDER STATUS ──
    if (status) {
      if (status === 'cancelled' && !verifyAuthHeaderOrCookie(request, ['admin'])) {
        return NextResponse.json({ error: 'Only owners can cancel orders.' }, { status: 403 });
      }
      const validStatuses: OrderStatus[] = ['received', 'preparing', 'ready', 'served', 'cancelled'];
      if (!validStatuses.includes(status as OrderStatus)) {
        return NextResponse.json({ error: 'Invalid status' }, { status: 400 });
      }

      const updated = await updateOrderStatus(id, status as OrderStatus);
      if (!updated) {
        return NextResponse.json({ error: 'Order not found' }, { status: 404 });
      }

      await addAuditLog({
        actor: 'kitchen',
        action: 'ORDER_STATUS_CHANGED',
        details: `Order #${updated.orderNumber} moved to "${status.toUpperCase()}" by Kitchen Staff (${staffName || 'Staff'})`,
        ipAddress: ip,
        userAgent,
      });

      return NextResponse.json({ success: true, order: updated });
    }

    return NextResponse.json({ error: 'No valid action or status specified' }, { status: 400 });
  } catch (error) {
    if (error instanceof RestrictedOrderEdit) return NextResponse.json({ error: error.message }, { status: 403 });
    if (error instanceof RangeError) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error('API PATCH /api/orders error:', error);
    return NextResponse.json({ error: 'Failed to update order' }, { status: 500 });
  }
}

export const DELETE = auditStaffMutation(handleDELETE);
async function handleDELETE(request: Request) {
  // Guard: Only admin can delete orders
  if (floorSession(request)) return NextResponse.json({ error: 'Only owners can delete orders.' }, { status: 403 });
  if (!verifyAuthHeaderOrCookie(request, ['admin'])) {
    return NextResponse.json({ error: 'Unauthorized. Admin credentials required to delete orders.' }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    const permanent = searchParams.get('permanent') === 'true';
    if (!id) {
      return NextResponse.json({ error: 'Order ID is required' }, { status: 400 });
    }

    return await deleteOrderResponse(id, permanent);
  } catch (error) {
    console.error('API DELETE /api/orders error:', error);
    return NextResponse.json({ error: 'Failed to delete order' }, { status: 500 });
  }
}

function maskPhoneNumber(phone: string): string {
  if (!phone || phone.length < 5) return '***';
  return phone.slice(0, 3) + '****' + phone.slice(-2);
}

function publicOrder(order: import('@/lib/types').Order) {
  const { tableKey: _key, customerLat: _lat, customerLng: _lng, printedBeforeCashPayment: _cashPrint, ...safe } = order;
  return { ...safe, customerPhone: maskPhoneNumber(order.customerPhone) };
}
