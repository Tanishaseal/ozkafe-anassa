import { manualBillAmounts } from '@/lib/pricing';
import { auditStaffMutation } from '@/lib/staffMutation';
import { canReadAudits } from '@/lib/auditAuth';
import { customOrderTimestamp } from '@/lib/customOrderDate';
import { deleteOrderResponse } from '@/lib/orderDeletion';
import { NextResponse } from 'next/server';
import { 
  getCafeSettings, 
  updateCafeSettings, 
  resetCafeSettings, 
  getOrderLedger,
  purgeAllOrdersAndLogs, 
  syncMenuToDatabase,
  getInventory, 
  restockInventoryItem, 
  updateInventoryItem, 
  getStaffSchedule, 
  updateStaffStatus,
  createOrder,
  RestrictedOrderEdit,
  updateOrderDetails
} from '@/lib/store';
import { floorSession, getTokenFromRequest, verifyAuthHeaderOrCookie, verifyToken } from '@/lib/auth';
import { isSupabaseConfigured } from '@/lib/supabaseServer';

export async function GET(request: Request) {
  if (floorSession(request)) {
    const {isOpen, gstPercent, warningTimeMinutes, dangerTimeMinutes} = await getCafeSettings();
    return NextResponse.json({success:true, settings:{isOpen, gstPercent, warningTimeMinutes, dangerTimeMinutes}, staff:[]}, {headers:{'Cache-Control':'private, no-store'}});
  }
  // Guard: Admin auth required
  if (!verifyAuthHeaderOrCookie(request, ['admin'])) {
    return NextResponse.json({ error: 'Unauthorized. Admin credentials required.' }, { status: 401 });
  }

  try {
    if (new URL(request.url).searchParams.get('view') === 'roster') {
      return NextResponse.json({ staff: await getStaffSchedule() }, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    const [settings, orders, inventory, staff] = await Promise.all([
      getCafeSettings(),
      getOrderLedger(),
      getInventory(),
      getStaffSchedule(),
    ]);

    // Compute key analytics
    const indiaOffset = 330 * 60 * 1000;
    const indiaNow = new Date(Date.now() + indiaOffset);
    const startOfToday = Date.UTC(indiaNow.getUTCFullYear(), indiaNow.getUTCMonth(), indiaNow.getUTCDate()) - indiaOffset;

    const todayOrders = orders.filter((o) => o.createdAt >= startOfToday && o.status !== 'cancelled' && !o.isDeleted);
    const todayRevenue = todayOrders.reduce((acc, o) => acc + (Number(o.total) || 0), 0);
    const activeOrders = orders.filter((o) => !o.printedAt && !o.isDeleted && o.status !== 'served' && o.status !== 'cancelled');

    // Item popularity calculation
    const itemSales: Record<string, { name: string; count: number; revenue: number }> = {};
    orders.forEach((o) => {
      if (o.status !== 'cancelled' && !o.isDeleted && Array.isArray(o.items)) {
        o.items.forEach((it) => {
          if (!it || !it.id) return;
          const qty = Number(it.quantity) || 1;
          const price = Number(it.price) || 0;
          if (!itemSales[it.id]) {
            itemSales[it.id] = { name: it.name || it.id, count: 0, revenue: 0 };
          }
          itemSales[it.id].count += qty;
          itemSales[it.id].revenue += price * qty;
        });
      }
    });

    const popularItems = Object.values(itemSales)
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    // Unique customer count
    const customerPhones = new Set<string>();
    todayOrders.forEach(o => {
      if (o.customerPhone) customerPhones.add(o.customerPhone);
    });

    return NextResponse.json({
      success: true,
      stats: {
        todayRevenue,
        todayTax: todayOrders.reduce((sum, order) => sum + (Number(order.taxAmount) || 0), 0),
        todayOrderCount: todayOrders.length,
        totalOrders: orders.filter(order => !order.isDeleted).length,
        activeOrderCount: activeOrders.length,
        todayCustomersCount: customerPhones.size,
        popularItems,
      },
      inventory,
      staff,
      database: {
        isConfigured: isSupabaseConfigured,
        provider: isSupabaseConfigured ? 'supabase' : 'fallback-memory',
      },
      settings,
    });
  } catch (error) {
    console.error('API GET /api/admin error:', error);
    return NextResponse.json({ error: 'Failed to fetch admin stats' }, { status: 500 });
  }
}

export const POST = auditStaffMutation(handlePOST);
async function handlePOST(request: Request) {
  // Guard: Admin auth required
  const floor = floorSession(request);
  if (!floor && !verifyAuthHeaderOrCookie(request, ['admin'])) {
    return NextResponse.json({ error: 'Unauthorized. Admin credentials required.' }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const action = searchParams.get('action');
    const body = await request.json().catch(() => ({}));
    if (floor) {
      const allowed = ['manual_order','edit_order','update_order','restock_inventory','update_inventory','sync_menu'];
      const actions = [action, body.action].filter(Boolean);
      if (!actions.length || actions.some(value => !allowed.includes(value))) {
        return NextResponse.json({error:'Owner access required'}, {status:403});
      }
    }

    // Action 1: Purge all orders and logs for live launch
    if (action === 'purge_database' || body.action === 'purge_database') {
      if (!canReadAudits(request)) return NextResponse.json({error:'Verified owner access required'},{status:403});
      const result = await purgeAllOrdersAndLogs();
      return NextResponse.json({
        success: true,
        message: 'Database orders, sales ledger, and audit logs wiped cleanly for live launch.',
        cleared: result,
      });
    }

    // Action 1b: Synchronize 76 PDF menu items to database
    if (action === 'sync_menu' || body.action === 'sync_menu') {
      const result = await syncMenuToDatabase();
      return NextResponse.json({
        success: true,
        message: 'All 76 PDF menu dishes and categories synchronized with database.',
        synced: result,
      });
    }

    // Action 2: Restock inventory item
    if (action === 'restock_inventory' || body.action === 'restock_inventory') {
      const { id, amount } = body;
      if (!id || typeof amount !== 'number') {
        return NextResponse.json({ error: 'Invalid restock parameters' }, { status: 400 });
      }
      const updated = await restockInventoryItem(id, amount);
      return NextResponse.json({ success: true, item: updated });
    }

    // Action 3: Update inventory item details
    if (action === 'update_inventory' || body.action === 'update_inventory') {
      const { id, updates } = body;
      if (!id || !updates || typeof updates !== 'object') {
        return NextResponse.json({ error: 'Invalid inventory update parameters' }, { status: 400 });
      }
      const updated = await updateInventoryItem(id, updates);
      return NextResponse.json({ success: true, item: updated });
    }

    // Action 4: Update staff shift status
    if (action === 'update_staff' || body.action === 'update_staff') {
      const { id, status } = body;
      if (!id || !['on_duty', 'break', 'off_duty'].includes(status)) {
        return NextResponse.json({ error: 'Invalid staff update parameters' }, { status: 400 });
      }
      const updated = await updateStaffStatus(id, status);
      return NextResponse.json({ success: true, staff: updated });
    }

    // Action 5: Create a manual in-person counter order from Admin
    if (action === 'manual_order' || body.action === 'manual_order') {
      const { tableNumber, customerName, customerPhone, customerFlat, items, createdAt, paymentMethod } = body;
      if (paymentMethod !== 'Cash' && paymentMethod !== 'UPI') {
        return NextResponse.json({ error: 'Choose Cash or UPI for the counter bill.' }, { status: 400 });
      }
      const actor = floor || verifyToken(getTokenFromRequest(request, 'oz_admin_token') || '');
      const timestamp = customOrderTimestamp(createdAt);
      if (timestamp === null) return NextResponse.json({ error: 'Custom orders must use a valid past or present date and time' }, { status: 400 });
      const amounts = manualBillAmounts(items, (await getCafeSettings()).gstPercent, body);
      if (!amounts) return NextResponse.json({ error: 'Review the items and refresh the bill before saving.' }, { status: 409 });
      const order = await createOrder({
        tableNumber: tableNumber || 'Takeaway',
        customerName: customerName || 'Counter Walk-in',
        customerPhone: customerPhone || '',
        customerFlat: customerFlat || undefined,
        items,
        ...amounts,
        specialInstructions: 'Payment method: ' + paymentMethod + '\nAdmin counter bill',
        createdAt: timestamp,
        status: 'served',
        isPaid: true,
        settledBy: actor?.name || 'Admin',
      });
      return NextResponse.json({ success: true, order });
    }

    // Action 6: Delete specific order
    if (action === 'delete_order' || body.action === 'delete_order') {
      const orderId = body.orderId || searchParams.get('id');
      const permanent = body.permanent === true || searchParams.get('permanent') === 'true';
      if (!orderId) {
        return NextResponse.json({ error: 'Order ID is required to delete' }, { status: 400 });
      }
      return await deleteOrderResponse(orderId, permanent);
    }

    // Action 7: Edit order receipt
    if (action === 'edit_order' || body.action === 'edit_order' || action === 'update_order') {
      const { orderId, updates } = body;
      if (!orderId || !updates) {
        return NextResponse.json({ error: 'Order ID and updates are required' }, { status: 400 });
      }
      const updated = await updateOrderDetails(orderId, updates, 'admin', undefined, Boolean(floor));
      if (!updated) return NextResponse.json({ error: 'Order not found' }, { status: 404 });
      return NextResponse.json({ success: true, order: updated });
    }

    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
  } catch (error) {
    if (error instanceof RestrictedOrderEdit) return NextResponse.json({ error: error.message }, { status: 403 });
    if (error instanceof RangeError) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error('API POST /api/admin error:', error);
    return NextResponse.json({ error: 'Failed to process admin action' }, { status: 500 });
  }
}

export const PATCH = auditStaffMutation(handlePATCH);
async function handlePATCH(request: Request) {
  // Guard: Admin auth required
  if (!verifyAuthHeaderOrCookie(request, ['admin'])) {
    return NextResponse.json({ error: 'Unauthorized. Admin credentials required.' }, { status: 401 });
  }

  try {
    const body = await request.json();
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid settings body' }, { status: 400 });
    }
    if (body.adminPin !== undefined && !String(body.adminPin).trim()) {
      return NextResponse.json({ error: 'Master Admin PIN cannot be empty' }, { status: 400 });
    }
    if (body.gstPercent !== undefined) {
      const gst = Number(body.gstPercent);
      if (isNaN(gst) || gst < 0 || gst > 100) {
        return NextResponse.json({ error: 'GST percent must be between 0 and 100' }, { status: 400 });
      }
      body.gstPercent = gst;
    }
    if (body.geofenceRadiusMeters !== undefined) {
      const rad = Number(body.geofenceRadiusMeters);
      if (isNaN(rad) || rad < 10 || rad > 10000) {
        return NextResponse.json({ error: 'Geofence radius must be between 10 and 10000 meters' }, { status: 400 });
      }
      body.geofenceRadiusMeters = rad;
    }
    const updated = await updateCafeSettings(body);
    return NextResponse.json({ success: true, settings: updated });
  } catch (error) {
    console.error('API PATCH /api/admin error:', error);
    return NextResponse.json({ error: 'Failed to update settings' }, { status: 500 });
  }
}

export const DELETE = auditStaffMutation(handleDELETE);
async function handleDELETE(request: Request) {
  // Guard: Admin auth required
  if (!verifyAuthHeaderOrCookie(request, ['admin'])) {
    return NextResponse.json({ error: 'Unauthorized. Admin credentials required.' }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const action = searchParams.get('action');
    const orderId = searchParams.get('orderId') || searchParams.get('id');

    if (action === 'delete_order' || (action !== 'purge_database' && orderId)) {
      return await deleteOrderResponse(orderId, searchParams.get('permanent') === 'true');
    }

    if (action === 'purge_database') {
      if (!canReadAudits(request)) return NextResponse.json({error:'Verified owner access required'},{status:403});
      const result = await purgeAllOrdersAndLogs();
      return NextResponse.json({ 
        success: true, 
        message: 'Database orders, sales ledger, and audit logs wiped cleanly for live launch.',
        cleared: result,
      });
    }

    const reset = await resetCafeSettings();
    return NextResponse.json({ success: true, settings: reset, message: 'Settings reset to defaults' });
  } catch (error) {
    console.error('API DELETE /api/admin error:', error);
    return NextResponse.json({ error: 'Failed to reset settings' }, { status: 500 });
  }
}
