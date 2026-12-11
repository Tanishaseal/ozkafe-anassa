'use client';
import { paymentModeLabel, receiptPaymentLabel } from '@/lib/paymentMode';
import { receiptPrinterIntent } from '@/lib/thermalReceipt';
import { Icon, IconText } from '@/components/Icon';
import DiscountSummary from '@/components/DiscountSummary';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import Image from 'next/image';
import { Order, StaffUser, MenuItem } from '@/lib/types';
import StaffAuthModal from '@/components/StaffAuthModal';
import { useStaffActivity } from '@/lib/useStaffActivity';
import BillDateTime from '@/components/BillDateTime';
import AccountPanel from '@/components/AccountPanel';
import SearchableDishPicker from '@/components/SearchableDishPicker';
import { logActionError, logOptimisticSuccess, logActionSuccess } from '@/lib/clientLog';

// Helper to get kitchen authorization headers (supports Bearer token for seamless cross-device auth)
const getKitchenAuthHeaders = (): Record<string, string> => {
  if (typeof window === 'undefined') return {};
  const token = localStorage.getItem('oz_kitchen_token') || localStorage.getItem('oz_admin_token');
  return token ? { Authorization: `Bearer ${token}`, 'X-Staff-Panel': 'kitchen' } : { 'X-Staff-Panel': 'kitchen' };
};

export default function KitchenDashboard() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  useStaffActivity('kitchen', isAuthenticated, setIsAuthenticated);
  const [currentUser, setCurrentUser] = useState<StaffUser | null>(null);
  const [isAccountPanelOpen, setIsAccountPanelOpen] = useState(false);
  const [staffName, setStaffName] = useState('');

  // Top Section Mode: 'board' (Live KDS Board with All 4 Sections), 'history' (15-Day Order History)
  const [kitchenViewMode, setKitchenViewMode] = useState<'board' | 'history'>('board');

  const [orders, setOrders] = useState<Order[]>([]);
  const [historyOrders, setHistoryOrders] = useState<Order[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [isManualRefreshingHistory, setIsManualRefreshingHistory] = useState(false);
  const [historyRefreshCooldown, setHistoryRefreshCooldown] = useState(false);
  const [historyRefreshSuccess, setHistoryRefreshSuccess] = useState(false);
  const [historySearch, setHistorySearch] = useState('');

  // Concurrency & in-flight locks to prevent data fetch spam
  const isFetchingOrdersRef = useRef(false);
  const isFetchingHistoryRef = useRef(false);
  const kitchenViewModeRef = useRef(kitchenViewMode);
  useEffect(() => { kitchenViewModeRef.current = kitchenViewMode; }, [kitchenViewMode]);

  const [availableMenuItems, setAvailableMenuItems] = useState<MenuItem[]>([]);

  // Custom / Previous Order Bill Creation State for Kitchen
  const [isCustomBillModalOpen, setIsCustomBillModalOpen] = useState(false);
  const [customBillDateTime, setCustomBillDateTime] = useState('');
  const [customBillTable, setCustomBillTable] = useState('Takeaway');
  const [customBillGuest, setCustomBillGuest] = useState('');
  const [customBillPhone, setCustomBillPhone] = useState('');
  const [customBillFlat, setCustomBillFlat] = useState('');
  const [customBillItems, setCustomBillItems] = useState<{ id: string; name: string; price: number; quantity: number; selectedSize: string; category?: string }[]>([]);
  const [customBillNotes, setCustomBillNotes] = useState('');
  const [customBillIsPaid, setCustomBillIsPaid] = useState(false);
  const [customBillPaymentMethod, setCustomBillPaymentMethod] = useState<'Cash' | 'UPI' | 'Card'>('Cash');
  const [isSubmittingCustomBill, setIsSubmittingCustomBill] = useState(false);
  const [customBillSuccessMsg, setCustomBillSuccessMsg] = useState('');
  const [adminDeleteAlert, setAdminDeleteAlert] = useState('');

  const getNowLocalDateTimeString = () => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const [recentServed, setRecentServed] = useState<Order[]>([]);
  const [clock, setClock] = useState('00:00:00');
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const stored = localStorage.getItem('oz_kds_sound');
    return stored !== null ? stored === 'true' : true;
  });
  const [printOrder, setPrintOrder] = useState<Order | null>(null);
  const [printRequested, setPrintRequested] = useState(false);
  const receiptRef = useRef<HTMLDivElement>(null);
  const [bluetoothBill, setBluetoothBill] = useState<{ order: Order; url: string } | null>(null);
  const [printError, setPrintError] = useState('');
  const pendingReceipt = useRef<{ order: Order; element: HTMLElement; gst: number; result: Promise<string> } | null>(null);
  const prepareReceipt = useCallback((order: Order, element: HTMLElement, gst: number) => {
    const cached = pendingReceipt.current;
    if (cached?.order === order && cached.element === element && cached.gst === gst) return cached.result;
    const result = receiptPrinterIntent(element);
    pendingReceipt.current = {order, element, gst, result};
    void result.catch(() => {
      if (pendingReceipt.current?.result === result) pendingReceipt.current = null;
    });
    return result;
  }, []);
  function printBill(order: Order) {
    if (bluetoothBill?.order === order && printOrder === order) {
      window.location.assign(bluetoothBill.url);
      return;
    }
    setPrintError('');
    setPrintOrder(order);
    setPrintRequested(true);
  }
  const [confirmingPrintId, setConfirmingPrintId] = useState<string | null>(null);
  const confirmPrinted = async (order: Order) => {
    if (!window.confirm('Confirm that this bill has printed successfully on the printer?')) return;
    setConfirmingPrintId(order.id);
    try {
      const response = await fetch('/api/orders', {method:'PATCH',headers:{'Content-Type':'application/json',...getKitchenAuthHeaders()},body:JSON.stringify({id:order.id,action:'mark_printed'})});
      const result = await response.json();
      if (!response.ok || !result.order) throw new Error(result.error || 'Could not confirm printing. Please retry.');
      setOrders(previous => previous.map(item => item.id === order.id ? result.order : item));
      setHistoryOrders(previous => [result.order,...previous.filter(item => item.id !== order.id)]);
    } catch (error) { alert(error instanceof Error ? error.message : 'Print confirmation failed.'); }
    finally { setConfirmingPrintId(null); }
  };

  const audioContextRef = useRef<AudioContext | null>(null);
  const ordersInitializedRef = useRef(false);
  const previousOrderIdsRef = useRef<Set<string>>(new Set());

  // Unlock Web Audio API on first user gesture
  useEffect(() => {
    const unlockAudio = () => {
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const dummy = audioContextRef.current || new AudioCtx();
          audioContextRef.current = dummy;
          if (dummy.state === 'suspended') {
            dummy.resume().catch(() => {});
          }
        }
      } catch {}
    };
    window.addEventListener('click', unlockAudio);
    window.addEventListener('touchstart', unlockAudio);
    return () => {
      window.removeEventListener('click', unlockAudio);
      window.removeEventListener('touchstart', unlockAudio);
      void audioContextRef.current?.close().catch(() => {});
      audioContextRef.current = null;
    };
  }, []);

  const toggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        localStorage.setItem('oz_kds_sound', String(next));
      }
      return next;
    });
  };

  // Dynamic KDS Configuration
  const [kitchenSettings, setKitchenSettings] = useState<{
    gstPercent: number;
    warningTimeMinutes: number;
    dangerTimeMinutes: number;
    allowOrderCancellation: boolean;
  }>({
    gstPercent: 5,
    warningTimeMinutes: 10,
    dangerTimeMinutes: 15,
    allowOrderCancellation: true,
  });

  const fetchKitchenSettings = async () => {
    try {
      const res = await fetch('/api/settings');
      if (res.ok) {
        const data = await res.json();
        if (data.settings) {
          setKitchenSettings({
            gstPercent: data.settings.gstPercent ?? 5,
            warningTimeMinutes: data.settings.warningTimeMinutes ?? 10,
            dangerTimeMinutes: data.settings.dangerTimeMinutes ?? 15,
            allowOrderCancellation: data.settings.allowOrderCancellation ?? true,
          });
        }
      }
    } catch {
      // silent
    }
  };

  useEffect(() => {
    setBluetoothBill(null);
    setPrintError('');
    if (!printOrder) {
      pendingReceipt.current = null;
      setPrintRequested(false);
      return;
    }
    const receipt = receiptRef.current;
    if (!receipt || !/Android/i.test(navigator.userAgent)) return;
    let active = true;
    void prepareReceipt(printOrder, receipt, kitchenSettings.gstPercent)
      .then(url => { if (active) setBluetoothBill({order: printOrder, url}); })
      .catch(() => { /* A print tap can retry preparation. */ });
    return () => { active = false; };
  }, [printOrder, kitchenSettings.gstPercent, prepareReceipt]);

  useEffect(() => {
    const element = receiptRef.current;
    if (!printRequested || !printOrder || !element) return;
    let cancelled = false;
    async function sendReceipt(order: Order, receipt: HTMLElement) {
      try {
        if (/Android/i.test(navigator.userAgent)) {
          const url = await prepareReceipt(order, receipt, kitchenSettings.gstPercent);
          if (cancelled) return;
          setBluetoothBill({order, url});
          window.location.assign(url);
        } else {
          await Promise.all([document.fonts.ready, ...Array.from(receipt.querySelectorAll('img'), img => img.decode())]);
          if (cancelled) return;
          window.print();
        }
      } catch {
        if (!cancelled) setPrintError('Could not prepare this receipt. Try again or choose a system printer.');
      } finally {
        if (!cancelled) setPrintRequested(false);
      }
    }
    void sendReceipt(printOrder, element);
    return () => { cancelled = true; };
  }, [printRequested, printOrder, kitchenSettings.gstPercent, prepareReceipt]);

  useEffect(() => {
    fetchKitchenSettings();

    // Verify session with server using Bearer token or cookie
    fetch(`/api/kitchen/auth?_t=${Date.now()}`, {
      headers: getKitchenAuthHeaders(),
    })
      .then(async (res) => {
        if (res.ok) {
          const data = await res.json();
          if (data.authenticated && data.staff) {
            setIsAuthenticated(true);
            setCurrentUser(data.staff);
            setStaffName(data.staff.name);

          }
        }
      })
      .catch(() => {});
  }, []);

  const handleLogout = async () => {
    if (!confirm('Lock Kitchen Display and sign out?')) return;
    localStorage.removeItem('oz_kitchen_token');
    localStorage.removeItem('anassa_kitchen_session');
    setIsAuthenticated(false);
    setCurrentUser(null);
    setIsAccountPanelOpen(false);
    await fetch('/api/kitchen/auth', {
      method: 'DELETE',
      headers: getKitchenAuthHeaders(),
    });
  };

  // Clock
  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setClock(
        now.toLocaleTimeString('en-IN', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: true,
        })
      );
    };
    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  // Fetch active orders (with in-flight concurrency lock to prevent data spam)
  const fetchOrders = useCallback(async () => {
    if (isFetchingOrdersRef.current) return;
    isFetchingOrdersRef.current = true;

    try {
      const res = await fetch(`/api/orders?status=active&_t=${Date.now()}`, {
        headers: getKitchenAuthHeaders(),
      });
      if (res.status === 401) {
        setIsAuthenticated(false);
        return;
      }
      if (res.ok) {
        const data: Order[] = await res.json();
        
        // Detect newly arrived orders and admin-deleted orders
        const currentIds = new Set(data.map((o) => o.id));
        let hasNew = false;
        data.forEach((o) => {
          if (o.status === 'received' && !o.printedAt && !previousOrderIdsRef.current.has(o.id)) {
            hasNew = true;
          }
        });

        if (hasNew && ordersInitializedRef.current && soundEnabled) {
          playChime();
        }

        ordersInitializedRef.current = true;
        previousOrderIdsRef.current = currentIds;
        setOrders(data);
        setRecentServed(prev => prev.filter(o => data.some(live => live.id === o.id)).map(o => data.find(live => live.id === o.id) || o));
      }
    } catch (err) {
      console.warn('KDS fetch error:', err);
    } finally {
      isFetchingOrdersRef.current = false;
    }
  }, [soundEnabled]);

  // Fetch 15-day kitchen order history (with anti-spam concurrency lock & manual refresh feedback)
  const fetchHistoryOrders = useCallback(async (isManual: boolean = false) => {
    if (isFetchingHistoryRef.current) return;
    if (isManual && historyRefreshCooldown) return;

    isFetchingHistoryRef.current = true;
    if (isManual) {
      setIsManualRefreshingHistory(true);
      setHistoryRefreshCooldown(true);
    }

    try {
      const res = await fetch(`/api/orders?history=true&_t=${Date.now()}`, {
        headers: getKitchenAuthHeaders(),
      });
      if (res.ok) {
        const data: Order[] = await res.json();
        setHistoryOrders(data);
        if (isManual) {
          setHistoryRefreshSuccess(true);
          setTimeout(() => setHistoryRefreshSuccess(false), 2000);
        }
      }
    } catch (err) {
      console.warn('KDS history fetch error:', err);
    } finally {
      isFetchingHistoryRef.current = false;
      if (isManual) {
        setIsManualRefreshingHistory(false);
        setTimeout(() => setHistoryRefreshCooldown(false), 3000);
      }
    }
  }, [historyRefreshCooldown]);

  // Fetch available menu items for receipt editing
  const fetchMenuItems = useCallback(async () => {
    try {
      const res = await fetch('/api/menu', {
        headers: getKitchenAuthHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.items) setAvailableMenuItems(data.items);
      }
    } catch {
      // silent
    }
  }, []);

  // Combined list for bill settlement and history
  const allCombinedOrders = useMemo(() => {
    const map = new Map<string, Order>();
    // Exclude deleted/cancelled orders from active queue map
    orders.forEach((o) => {
      if (!o.isDeleted && o.status !== 'cancelled') map.set(o.id, o);
    });
    // History orders may contain completed and cancelled/deleted records for historical review
    historyOrders.forEach((o) => { if (!map.has(o.id) || map.get(o.id)!.updatedAt < o.updatedAt) map.set(o.id, o); });
    recentServed.forEach((o) => {
      if (!o.isDeleted && o.status !== 'cancelled' && (!map.has(o.id) || map.get(o.id)!.updatedAt < o.updatedAt)) map.set(o.id, o);
    });
    return Array.from(map.values()).sort((a, b) => b.createdAt - a.createdAt);
  }, [orders, historyOrders, recentServed]);

  const filteredHistoryOrders = useMemo(() => {
    return allCombinedOrders.filter((o) => {
      if (!o.printedAt && !o.isDeleted && o.status !== 'served' && o.status !== 'cancelled') return false;
      if (historySearch.trim()) {
        const q = historySearch.toLowerCase().trim();
        const num = (o.orderNumber || '').toLowerCase();
        const name = (o.customerName || '').toLowerCase();
        const phone = (o.customerPhone || '').toLowerCase();
        const flat = (o.customerFlat || '').toLowerCase();
        return num.includes(q) || name.includes(q) || phone.includes(q) || flat.includes(q);
      }
      return true;
    });
  }, [allCombinedOrders, historySearch]);

  // ── CUSTOM / PREVIOUS ORDER BILL CREATION ──
  const openCustomBillModal = async () => {
    setCustomBillDateTime(getNowLocalDateTimeString());
    setCustomBillTable('Takeaway');
    setCustomBillGuest('');
    setCustomBillPhone('');
    setCustomBillFlat('');
    setCustomBillNotes('');
    setCustomBillIsPaid(false);
    setCustomBillPaymentMethod('Cash');

    let items = availableMenuItems;
    if (!items || items.length === 0) {
      try {
        const res = await fetch('/api/menu', {
          headers: getKitchenAuthHeaders(),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.items) {
            items = data.items;
            setAvailableMenuItems(data.items);
          }
        }
      } catch {
        // silent
      }
    }

    if (items && items.length > 0) {
      const first = items[0];
      setCustomBillItems([
        {
          id: first.id,
          name: first.name,
          price: first.price,
          quantity: 1,
          selectedSize: first.sizes?.[0] || 'Regular',
          category: first.category,
        },
      ]);
    } else {
      setCustomBillItems([]);
    }

    setIsCustomBillModalOpen(true);
  };

  const handleAddCustomBillItem = () => {
    if (availableMenuItems.length === 0) return;
    const item = availableMenuItems[0];
    setCustomBillItems((prev) => [
      ...prev,
      {
        id: item.id,
        name: item.name,
        price: item.price,
        quantity: 1,
        selectedSize: item.sizes?.[0] || 'Regular',
        category: item.category,
      },
    ]);
  };

  const handleUpdateCustomBillItem = (
    index: number,
    updates: Partial<{ id: string; name: string; price: number; quantity: number; selectedSize: string; category?: string }>
  ) => {
    setCustomBillItems((prev) =>
      prev.map((it, i) => {
        if (i !== index) return it;
        const updated = { ...it, ...updates };
        if (updates.id) {
          const matched = availableMenuItems.find((m) => m.id === updates.id);
          if (matched) {
            updated.name = matched.name;
            updated.price = matched.price;
            updated.category = matched.category;
            updated.selectedSize = matched.sizes?.[0] || 'Regular';
          }
        }
        return updated;
      })
    );
  };

  const handleRemoveCustomBillItem = (index: number) => {
    setCustomBillItems((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmitCustomBill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (customBillItems.length === 0) {
      alert('Please add at least one dish / item to the custom bill.');
      return;
    }

    for (const it of customBillItems) {
      if (!it.id) {
        alert('Please choose a valid dish for all items.');
        return;
      }
    }

    if (customBillFlat.trim()) {
      const hasDigits = /\d/.test(customBillFlat.trim());
      const hasLetters = /[a-zA-Z]/.test(customBillFlat.trim());
      if (!hasDigits || !hasLetters) {
        alert('Flat Number must contain both digits and letters (e.g. 14B or Tower 2 - 14B).');
        return;
      }
    }

    const previousHistory = [...historyOrders];
    const subtotal = customBillItems.reduce((sum, it) => sum + (Number(it.price) || 0) * (Number(it.quantity) || 1), 0);
    const gstRate = kitchenSettings.gstPercent;
    const taxAmount = Number(((subtotal * gstRate) / 100).toFixed(2));
    const total = subtotal + taxAmount;
    const customCreatedAt = customBillDateTime ? new Date(customBillDateTime).getTime() : Date.now();
    if (!Number.isFinite(customCreatedAt) || customCreatedAt > Date.now()) {
      alert("Custom orders must use a valid past or present date and time.");
      return;
    }

    const optId = `opt-custom-${Date.now()}`;
    const optNum = `oz-anassa-${Math.floor(Date.now() / 1000).toString().slice(-4)}`;
    const notes = customBillNotes.trim() || `Custom bill recorded from Kitchen by ${currentUser?.name || staffName || 'Kitchen Staff'}`;
    const optimisticCustomOrder: Order = {
      id: optId,
      orderNumber: optNum,
      tableNumber: customBillTable,
      customerName: customBillGuest.trim() || 'Counter Walk-in',
      customerPhone: customBillPhone.trim(),
      customerFlat: customBillFlat.trim() || undefined,
      items: customBillItems.map((it) => ({
        id: it.id,
        name: it.name,
        price: it.price,
        quantity: Math.max(1, Number(it.quantity) || 1),
        selectedSize: it.selectedSize || 'Regular',
        category: it.category || 'General',
      })),
      subtotal,
      taxAmount,
      total,
      specialInstructions: customBillIsPaid ? `Payment method: ${customBillPaymentMethod}\n${notes}` : notes,
      createdAt: customCreatedAt,
      updatedAt: Date.now(),
      status: 'served',
      isPaid: customBillIsPaid,
      settledBy: customBillIsPaid ? (currentUser?.name || staffName || 'Kitchen Staff') : undefined,
    };

    // ── STEP 1: OPTIMISTIC UI UPDATE ──
    setHistoryOrders((prev) => [optimisticCustomOrder, ...prev]);
    setIsCustomBillModalOpen(false);
    setCustomBillSuccessMsg(`✓ Custom Bill #${optNum} successfully recorded!`);
    setTimeout(() => setCustomBillSuccessMsg(''), 5000);
    setKitchenViewMode('history');
    logOptimisticSuccess('Kitchen Custom Bill Recorded Instantly', optimisticCustomOrder);

    // ── STEP 2: BACKGROUND DATABASE SYNC ──
    setIsSubmittingCustomBill(true);
    let res: Response | null = null;
    const payload = {
      action: 'kitchen_custom_order',
      tableNumber: customBillTable,
      customerName: customBillGuest.trim() || 'Counter Walk-in',
      customerPhone: customBillPhone.trim(),
      customerFlat: customBillFlat.trim() || undefined,
      items: customBillItems.map((it) => ({
        id: it.id,
        name: it.name,
        price: it.price,
        quantity: Math.max(1, Number(it.quantity) || 1),
        selectedSize: it.selectedSize || 'Regular',
        category: it.category || 'General',
      })),
      subtotal,
      taxAmount,
      total,
      specialInstructions: optimisticCustomOrder.specialInstructions,
      createdAt: customCreatedAt,
      status: 'served',
      isPaid: customBillIsPaid,
      settledBy: customBillIsPaid ? (currentUser?.name || staffName || 'Kitchen Staff') : undefined,
      staffName: currentUser?.name || staffName || 'Kitchen Staff',
    };

    try {
      res = await fetch('/api/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getKitchenAuthHeaders(),
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        let errData: unknown = null;
        try { errData = await res.json(); } catch {}
        throw new Error(`Server returned HTTP ${res.status}: ${JSON.stringify(errData)}`);
      }

      const data = await res.json();
      const createdOrder: Order = data.order;
      setHistoryOrders((prev) => prev.map((o) => (o.id === optId ? createdOrder : o)));
      logActionSuccess('Kitchen Custom Bill Persisted to Database', createdOrder);
    } catch (err) {
      // ── STEP 3: ROLLBACK UI STATE ON FAILURE ──
      setHistoryOrders(previousHistory);

      logActionError({
        action: 'Kitchen Custom Bill Creation',
        endpoint: '/api/orders',
        method: 'POST',
        payload,
        status: res?.status,
        error: err,
        rollbackState: { removedOptimisticOrderId: optId },
      });
    } finally {
      setIsSubmittingCustomBill(false);
    }
  };

  // Crisp Restaurant Order Notification Chime
  const playChime = async () => {
    if (!soundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = audioContextRef.current || new AudioCtx();
      audioContextRef.current = ctx;
      if (ctx.state !== 'running') await ctx.resume();

      const now = ctx.currentTime;

      // Tone 1: D5 (587.33 Hz)
      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(587.33, now);
      gain1.gain.setValueAtTime(0.4, now);
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      osc1.connect(gain1);
      gain1.connect(ctx.destination);
      osc1.start(now);
      osc1.stop(now + 0.45);

      // Tone 2: A5 (880.00 Hz)
      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(880, now + 0.15);
      gain2.gain.setValueAtTime(0.5, now + 0.15);
      gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.85);
      osc2.connect(gain2);
      gain2.connect(ctx.destination);
      osc2.start(now + 0.15);
      osc2.stop(now + 0.85);
    } catch {
      // AudioContext unavailable or blocked
    }
  };

  // Initial fetch and Realtime SSE + Smart Polling Fallback
  useEffect(() => {
    if (!isAuthenticated) return;

    fetchOrders();
    fetchHistoryOrders();
    fetchMenuItems();

    // 1. Server-Sent Events (SSE) Stream with debouncing to prevent event spam
    let eventSource: EventSource | null = null;
    let sseDebounceTimer: NodeJS.Timeout | null = null;
    try {
      const token = typeof window !== 'undefined'
        ? (localStorage.getItem('oz_kitchen_token') || localStorage.getItem('oz_admin_token') || '')
        : '';
      const streamUrl = token ? `/api/orders/stream?token=${encodeURIComponent(token)}` : '/api/orders/stream';
      eventSource = new EventSource(streamUrl);
      eventSource.addEventListener('order', () => {
        if (sseDebounceTimer) clearTimeout(sseDebounceTimer);
        sseDebounceTimer = setTimeout(() => {
          fetchOrders();
          if (kitchenViewModeRef.current === 'history') {
            fetchHistoryOrders(false);
          }
        }, 350);
      });
    } catch (err) {
      console.warn('SSE connection failed, using smart poll:', err);
    }

    // 2. Smart Polling: active orders every 5s; history polled only when on History tab (every 12s)
    let pollTick = 0;
    const interval = setInterval(() => {
      fetchOrders();
      pollTick++;
      if (pollTick % 2 === 0) {
        fetchHistoryOrders(false);
      }
    }, 5000);

    return () => {
      clearInterval(interval);
      if (sseDebounceTimer) clearTimeout(sseDebounceTimer);
      if (eventSource) eventSource.close();
    };
  }, [isAuthenticated, fetchOrders, fetchHistoryOrders, fetchMenuItems]);

  // Fullscreen toggle
  const toggleFullScreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  // Filter columns
  const receivedOrders = orders.filter((o) => !o.isDeleted && !o.printedAt && o.status !== 'served' && o.status !== 'cancelled');

  // Dynamic window / tab title alert for kitchen staff
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (receivedOrders.length > 0) {
      document.title = `(${receivedOrders.length}) NEW ORDER! - OZKAFE Kitchen`;
    } else if (orders.length > 0) {
      document.title = `(${orders.length} Active) - OZKAFE Kitchen`;
    } else {
      document.title = 'OZKAFE Kitchen Display (KDS)';
    }
  }, [receivedOrders.length, orders.length]);

  // Elapsed time calculation
  const getElapsedMinutes = (timestamp: number) => {
    return Math.floor((Date.now() - timestamp) / 60000);
  };

  // ── STAFF AUTHENTICATION GATE ──
  if (!isAuthenticated) {
    return (
      <StaffAuthModal
        isOpen={!isAuthenticated}
        consoleType="kitchen"
        onAuthenticated={(user) => {
          setCurrentUser(user);
          setIsAuthenticated(true);
          setStaffName(user.name);
          fetchOrders();
          fetchHistoryOrders();
        }}
      />
    );
  }

  return (
    <div className="kitchen-wrapper">
      {/* ── HEADER ── */}
      <header className="kitchen-header">
        <div className="kitchen-header-left">
          <Image
            src="/images/ozkafe_logo.jpeg"
            alt="OZKAFE"
            width={44}
            height={44}
            className="kitchen-logo"
            style={{ borderRadius: 10 }}
          />
          <div>
            <h1 className="kitchen-title">OZKAFE</h1>
            <span className="kitchen-subtitle">KITCHEN DISPLAY SYSTEM (KDS) · {staffName || 'Staff On Duty'}</span>
          </div>
        </div>

        <div className="kitchen-header-right">
          <span className="kds-status-badge">
            <span className="status-live-dot" /> LIVE
          </span>
          <div className="kitchen-clock">{clock}</div>

          <button
            onClick={toggleSound}
            className={`btn-kds-header ${soundEnabled ? 'active' : ''}`}
            title={soundEnabled ? 'Order sound alert is ON (click to mute)' : 'Order sound alert is MUTED (click to turn ON)'}
            style={{
              background: soundEnabled ? '#FEF3C7' : '#F4EFEA',
              color: soundEnabled ? '#92400E' : '#78716C',
              borderColor: soundEnabled ? '#F59E0B' : '#E5DFD7',
              fontWeight: 700,
            }}
          >
            <IconText>{soundEnabled ? '🔔 Sound ON' : '🔕 Sound OFF'}</IconText>
          </button>

          <button
            onClick={toggleFullScreen}
            className="btn-kds-header"
            title="Toggle KDS Fullscreen"
          >
            <Icon name="expand" /> Fullscreen
          </button>

          {/* Account Profile Badge Button */}
          <div
            onClick={() => setIsAccountPanelOpen(true)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '4px 10px',
              borderRadius: 8,
              background: '#FFFFFF',
              border: '1px solid #E5DFD7',
              cursor: 'pointer',
              boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
            }}
            title="Click to view & customize account"
          >
            <div
              style={{
                width: 26,
                height: 26,
                borderRadius: '50%',
                background: currentUser?.avatarColor || '#15803D',
                color: '#FFF',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 800,
                fontSize: 11,
              }}
            >
              {currentUser?.avatarInitials || 'KS'}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', textAlign: 'left' }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: '#1A1410', lineHeight: 1.2 }}>
                {currentUser?.name || staffName || 'Kitchen Staff'}
              </span>
              <span style={{ fontSize: 10, color: '#685E54' }}>
                {currentUser?.badge || 'Kitchen Lead'}
              </span>
            </div>
          </div>
        </div>
      </header>

      {/* ── KITCHEN TOP VIEW NAVIGATION (Live KDS Board with All 4 Columns & 15-Day History) ── */}
      <nav className="kds-view-nav" aria-label="Kitchen Display Sections">
        <button
          type="button"
          onClick={() => setKitchenViewMode('board')}
          className={`kds-view-btn ${kitchenViewMode === 'board' ? 'active' : ''}`}
        >
          <span><Icon name="chef" /> Live KDS Board</span>
          {receivedOrders.length > 0 ? (
            <span className="kds-view-badge" style={{ background: '#DC2626', color: '#FFF', fontWeight: 800 }}>
              {receivedOrders.length} NEW
            </span>
          ) : (
            <span className="kds-view-badge">{receivedOrders.length}</span>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            setKitchenViewMode('history');
            fetchHistoryOrders();
          }}
          className={`kds-view-btn ${kitchenViewMode === 'history' ? 'active' : ''}`}
        >
          <span><Icon name="receipt" /> Order History</span>
          <span className="kds-view-badge">Past Orders</span>
        </button>

        <button
          type="button"
          onClick={openCustomBillModal}
          className="kds-view-btn kds-custom-bill-btn"
          title="Add a custom bill for previous orders directly to history and admin records"
        >
          <span><Icon name="receipt" /> + Add Custom Bill</span>
          <span className="kds-view-badge" style={{ background: '#8E402A', color: '#FFFFFF', fontSize: 10, letterSpacing: 0.3 }}>
            PREVIOUS ORDER
          </span>
        </button>
      </nav>

      {/* Custom Bill Feedback Toast */}
      {customBillSuccessMsg && (
        <div
          style={{
            background: '#DCFCE7',
            color: '#15803D',
            borderBottom: '1px solid #86EFAC',
            padding: '10px 24px',
            fontWeight: 700,
            fontSize: 13,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            animation: 'fadeIn 0.2s ease',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 16 }}><Icon name="check" /></span>
            <span>{customBillSuccessMsg.replace(/^✓\s*/, '')}</span>
          </div>
          <button
            type="button"
            onClick={() => setCustomBillSuccessMsg('')}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#15803D',
              fontSize: 16,
              cursor: 'pointer',
              fontWeight: 800,
            }}
           aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
      )}

      {/* Admin Order Deleted Notification Toast */}
      {adminDeleteAlert && (
        <div
          style={{
            background: '#FEE2E2',
            color: '#991B1B',
            borderBottom: '1px solid #FCA5A5',
            padding: '10px 24px',
            fontWeight: 700,
            fontSize: 13,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            animation: 'fadeIn 0.2s ease',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 16 }}><Icon name="warning" /></span>
            <span>{adminDeleteAlert}</span>
          </div>
          <button
            type="button"
            onClick={() => setAdminDeleteAlert('')}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#991B1B',
              fontSize: 16,
              cursor: 'pointer',
              fontWeight: 800,
            }}
           aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
      )}

      {/* ── VIEW 1: LIVE KANBAN BOARD ── */}
      {kitchenViewMode === 'board' && (
        <>
          {/* 3-COLUMN BOARD */}
          <main className="kds-board kds-receipts-board">
            {/* COLUMN 1: NEW / RECEIVED */}
            <section className="kds-column col-type-received mobile-active">
              <div className="column-header col-received">
                <div className="col-header-left">
                  <span className="col-dot"></span>
                  <h2>NEW ORDERS</h2>
                </div>
                <span className="col-count-badge">{receivedOrders.length}</span>
              </div>

              <div className="kds-cards-container">
                {receivedOrders.length === 0 ? (
                  <div className="empty-kds-state">
                    <span className="empty-icon"><Icon name="coffee" /></span>
                    <p>No incoming orders at the moment</p>
                    <span className="empty-sub">New customer and takeaway orders will chime and appear here in real-time.</span>
                  </div>
                ) : (
                  receivedOrders.map((order) => {
                    const elapsedMinutes = getElapsedMinutes(order.createdAt);
                    const isDanger = elapsedMinutes >= kitchenSettings.dangerTimeMinutes;
                    const isWarning = elapsedMinutes >= kitchenSettings.warningTimeMinutes;

                    return (
                      <div
                        key={order.id}
                        className={`kds-order-card ${isDanger ? 'timer-danger' : isWarning ? 'timer-warning' : ''}`}
                      >
                        <div className="card-top-bar">
                          <div className="table-badge">
                            {order.tableNumber === 'Takeaway' || order.tableNumber === 0 ? (
                              <span><Icon name="bag" /> TAKEAWAY & IN-FLAT</span>
                            ) : (
                              <span><Icon name="utensils" /> TABLE {order.tableNumber}</span>
                            )}
                          </div>
                          <div className="order-timer">
                            <span><Icon name="clock" /> {elapsedMinutes}m ago</span>
                          </div>
                        </div>

                        <div className="card-customer-row">
                          <span className="card-cust-name"><Icon name="user" /> {order.customerName}</span>
                          <span className="card-cust-phone">{order.customerPhone}</span>
                        </div>

                        {order.customerFlat && (
                          <div className="card-flat-row">
                            <span><Icon name="building" /> Flat: <strong>{order.customerFlat}</strong></span>
                          </div>
                        )}

                        <div className="card-order-num">
                          {order.orderNumber}
                        </div>

                        <div style={{ fontSize: 11, color: '#78716C', margin: '2px 0 6px 0', display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span><Icon name="calendar" /> {new Date(order.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
                          <span>•</span>
                          <span><Icon name="clock" /> {new Date(order.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span>
                        </div>

                        <div className="card-items-list">
                          {order.items.map((it, idx) => (
                            <div key={idx} className="kds-item-row">
                              <span className="item-qty">{it.quantity}x</span>
                              <span className="item-name">
                                {it.name}
                                {it.selectedSize && it.selectedSize !== 'Regular' && (
                                  <span className="item-size-tag">({it.selectedSize})</span>
                                )}
                              </span>
                            </div>
                          ))}
                        </div>

                        <div className="kds-card-actions">
                          <button className="kds-action-btn btn-start-prep" onClick={() => printBill(order)}><Icon name="printer" /> Print Bill</button>

                          <button
                            type="button"
                            className="btn-kds-view-receipt"
                            title="View / Print Receipt"
                            onClick={() => setPrintOrder(order)}
                          >
                            <Icon name="receipt" /> View Bill
                          </button>
                          <button type="button" className="btn-kds-view-receipt" style={{flexBasis:'100%'}} disabled={confirmingPrintId === order.id} onClick={() => confirmPrinted(order)}>
                            <Icon name="check" /> {confirmingPrintId === order.id ? 'Saving...' : 'Bill has been printed'}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>

          </main>
        </>
      )}

      {/* ── VIEW 3: 15-DAY ORDER HISTORY SECTION ── */}
      {kitchenViewMode === 'history' && (
        <div className="kds-section-view">
          <div className="kds-section-header">
            <div className="kds-section-title-wrap">
              <h2><Icon name="receipt" /> Kitchen Order History (Past Orders)</h2>
              <p>{filteredHistoryOrders.length} past orders</p>
            </div>

            <div className="kds-section-controls">
              <input
                type="text"
                placeholder="Search order #, guest, phone or flat..."
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                className="kds-search-input"
              />

              <button
                type="button"
                onClick={() => fetchHistoryOrders(true)}
                disabled={isManualRefreshingHistory || historyRefreshCooldown}
                className="kds-action-btn-refresh"
                style={{
                  height: 38,
                  padding: '0 14px',
                  borderRadius: 10,
                  border: `1px solid ${historyRefreshSuccess ? '#86EFAC' : '#D6D3D1'}`,
                  background: historyRefreshSuccess ? '#F0FDF4' : '#FFFFFF',
                  color: historyRefreshSuccess ? '#15803D' : '#44403C',
                  fontSize: 12.5,
                  fontWeight: 700,
                  cursor: (isManualRefreshingHistory || historyRefreshCooldown) ? 'not-allowed' : 'pointer',
                  opacity: (isManualRefreshingHistory || historyRefreshCooldown) && !historyRefreshSuccess ? 0.7 : 1,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  transition: 'all 0.2s ease',
                }}
                title={historyRefreshCooldown ? 'Cooldown active - please wait a moment before refreshing again' : 'Refresh order history from server'}
              >
                <span>
                  <IconText>{isManualRefreshingHistory
                    ? '⏳ Refreshing...'
                    : historyRefreshSuccess
                    ? '✓ History Updated'
                    : '🔄 Refresh History'}</IconText>
                </span>
              </button>
            </div>
          </div>

          {filteredHistoryOrders.length === 0 ? (
            <div className="empty-kds-state" style={{ background: '#FFF', borderRadius: 14, border: '1px solid #E5DFD7' }}>
              <span className="empty-icon"><Icon name="receipt" /></span>
              <p>No past orders found</p>
              <span className="empty-sub">Printed bills and past orders appear here.</span>
              <button
                type="button"
                onClick={openCustomBillModal}
                className="kds-action-btn-custom-bill"
                style={{ marginTop: 14 }}
              >
                <Icon name="receipt" /> + Add Custom Bill for Previous Order
              </button>
            </div>
          ) : (
            <div className="kds-history-table-box" tabIndex={0} role="region" aria-label="Past orders table">
              <table className="kds-history-table">
                <thead>
                  <tr>
                    <th>Order #</th>
                    <th>Date & Time</th>
                    <th>Table / Flat</th>
                    <th>Customer</th>
                    <th>Items Summary</th>
                    <th>Total</th>
                    <th>Payment</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredHistoryOrders.map((ord) => (
                    <tr key={ord.id}>
                      <td>
                        <strong style={{ fontFamily: 'var(--font-mono, monospace)', color: '#1C1917' }}>{ord.orderNumber}</strong>
                        {ord.printedAt && <div>Bill printed</div>}
                      </td>
                      <td style={{ whiteSpace: 'nowrap', fontSize: 12 }}>
                        <div><Icon name="calendar" /> {new Date(ord.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</div>
                        <div style={{ color: '#78716C' }}><Icon name="clock" /> {new Date(ord.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</div>
                      </td>
                      <td>
                        <span className="table-badge" style={{ fontSize: 11, padding: '3px 8px' }}>
                          {ord.tableNumber === 0 || ord.tableNumber === 'Takeaway' || ord.tableNumber === '0' ? 'Takeaway' : `Table ${ord.tableNumber}`}
                        </span>
                        {ord.customerFlat && (
                          <div style={{ fontSize: 11, color: '#B45309', fontWeight: 700, marginTop: 3 }}>
                            Flat {ord.customerFlat}
                          </div>
                        )}
                      </td>
                      <td>
                        <div style={{ fontWeight: 700 }}>{ord.customerName}</div>
                        <div style={{ fontSize: 11, color: '#78716C' }}>{ord.customerPhone}</div>
                      </td>
                      <td style={{ maxWidth: 220, fontSize: 12, color: '#44403C' }}>
                        {ord.items.map((it) => `${it.quantity}x ${it.name}`).join(', ')}
                      </td>
                      <td>
                        <strong style={{ fontSize: 14 }}>₹{ord.total}</strong>
                      </td>
                      <td>
                        <div>Payment mode: {paymentModeLabel(ord)}</div>
                        {ord.isDeleted || ord.status === 'cancelled' || ord.deletedBy === 'admin' ? (
                          <span
                            style={{
                              fontSize: 10.5,
                              fontWeight: 800,
                              background: '#FEE2E2',
                              color: '#991B1B',
                              padding: '3px 8px',
                              borderRadius: 6,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                            }}
                          >
                            <Icon name="close" /> DELETED BY ADMIN
                          </span>
                        ) : ord.isPaid ? (
                          <span className="settle-badge-paid" style={{ fontSize: 11 }}>
                            <Icon name="check" /> PAID
                          </span>
                        ) : null}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        {ord.isDeleted || ord.status === 'cancelled' || ord.deletedBy === 'admin' ? (
                          <span style={{ fontSize: 11.5, color: '#991B1B', fontWeight: 700, paddingRight: 6 }}>
                            Deleted by Admin
                          </span>
                        ) : (
                          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', alignItems: 'center' }}>
                            <button
                              type="button"
                              onClick={() => setPrintOrder(ord)}
                              className="btn-kds-view-receipt"
                              style={{ height: 32, padding: '0 10px', fontSize: 11.5 }}
                              title="Check Bill / Receipt"
                            >
                              <Icon name="receipt" /> View Bill
                            </button>
                            <button type="button" className="btn-kds-view-receipt" onClick={() => printBill(ord)}><Icon name="printer" /> Print Bill</button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── FINAL ORDER RECEIPT MODAL (PRINTED AT THE END AFTER ORDER IS SERVED) ── */}
      {printOrder && (() => {
        const orderSubtotal = printOrder.subtotal && printOrder.subtotal > 0
          ? printOrder.subtotal
          : printOrder.items.reduce((sum, it) => sum + (Number(it.price) || 0) * (Number(it.quantity) || 1), 0);

        const gstPercent = printOrder.christmasOffer ? 5 : kitchenSettings.gstPercent;
        const orderTax = printOrder.taxAmount ?? 0;

        const halfRate = (gstPercent / 2).toFixed(1);
        const cgst = Number((orderTax / 2).toFixed(2));
        const sgst = Number((orderTax - cgst).toFixed(2));

        const orderTotal = printOrder.total;

        const totalQty = printOrder.items.reduce((sum, it) => sum + (Number(it.quantity) || 1), 0);

        return (
          <div className="admin-modal-overlay" onClick={() => setPrintOrder(null)}>
            <div
              className="admin-modal-box"
              onClick={(e) => e.stopPropagation()}
              style={{
                position: 'relative',
                maxWidth: 420,
                overflowY: 'auto',
                display: 'block',
                overscrollBehavior: 'contain',
                padding: '22px 24px',
                background: '#FFFFFF',
                backgroundColor: '#FFFFFF',
                borderRadius: 16,
                boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.35)',
                border: '1px solid #E5DFD7',
              }}
            >
              {/* TOP-RIGHT ACCESSIBLE CROSS BUTTON */}
              <button
                type="button"
                onClick={() => setPrintOrder(null)}
                aria-label="Close Receipt"
                title="Close"
                style={{
                  position: 'absolute',
                  top: 12,
                  right: 12,
                  width: 32,
                  height: 32,
                  borderRadius: '50%',
                  border: '1px solid #D6D3D1',
                  background: '#F5F5F4',
                  color: '#44403C',
                  fontSize: 18,
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  zIndex: 20,
                  padding: 0,
                  lineHeight: 1,
                  boxShadow: '0 2px 4px rgba(0,0,0,0.06)',
                }}
              >
                <Icon name="close" />
              </button>

              <div
                ref={receiptRef}
                className="kot-print-area"
                style={{
                  fontFamily: 'var(--font-mono), monospace',
                  fontSize: 12,
                  color: '#1C1917',
                  background: '#FFFFFF',
                  backgroundColor: '#FFFFFF',
                }}
              >
                {/* STORE & ORDER ID */}
                <div style={{ textAlign: 'center', borderBottom: '1.5px dashed #78716C', paddingBottom: 10, marginBottom: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 8 }}>
                    <img
                      src="/images/ozkafe_logo.jpeg"
                      alt="OZKAFE"
                      style={{ width: 48, height: 48, borderRadius: '50%', objectFit: 'cover' }}
                    />
                  </div>
                  <h2 style={{ fontSize: 18, margin: '0 0 2px', fontWeight: 900 }}>OZKAFE · ANASSA</h2>
                  <div style={{ fontSize: 13, fontWeight: 800, marginTop: 4, color: '#1C1917' }}>
                    Order ID: {printOrder.orderNumber}
                  </div>
                  <div style={{fontSize:11,fontWeight:700,marginTop:4}}>
                    {receiptPaymentLabel(printOrder)}
                  </div>
                  <div style={{ fontSize: 11, color: '#666', marginTop: 2 }}>
                    {new Date(printOrder.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}, {new Date(printOrder.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </div>
                </div>

                {/* ITEMS ORDERED */}
                <table style={{ width: '100%', fontSize: 11.5, borderBottom: '1.5px dashed #78716C', paddingBottom: 8, marginBottom: 8, borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ textAlign: 'left', borderBottom: '1px solid #ddd', fontSize: 10.5 }}>
                      <th style={{ padding: '4px 0' }}>ITEM</th>
                      <th style={{ padding: '4px 0', textAlign: 'center' }}>QTY</th>
                      <th style={{ padding: '4px 0', textAlign: 'right' }}>RATE</th>
                      <th style={{ padding: '4px 0', textAlign: 'right' }}>AMOUNT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {printOrder.items.map((it, i) => {
                      const itemRate = Number(it.price) || 0;
                      const itemQty = Number(it.quantity) || 1;
                      const itemAmt = itemRate * itemQty;
                      return (
                        <tr key={i}>
                          <td style={{ padding: '4px 0', fontWeight: 600 }}>
                            {it.name}
                            {it.selectedSize && it.selectedSize !== 'Regular' ? ` (${it.selectedSize})` : ''}
                          </td>
                          <td style={{ textAlign: 'center', fontWeight: 'bold', width: 36, padding: '4px 0' }}>{itemQty}x</td>
                          <td style={{ textAlign: 'right', padding: '4px 0', color: '#555' }}>₹{itemRate.toFixed(2)}</td>
                          <td style={{ textAlign: 'right', padding: '4px 0', fontWeight: 700 }}>₹{itemAmt.toFixed(2)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                <div style={{ fontSize: 12, marginBottom: 8 }}>Payment mode: {paymentModeLabel(printOrder)}</div>
                {/* PRICES, GST & TOTAL */}
                <div style={{ fontSize: 11.5, paddingBottom: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                    <span style={{ color: '#57534E' }}>Item Subtotal:</span>
                    <span style={{ fontWeight: 700 }}>₹{orderSubtotal.toFixed(2)}</span>
                  </div>
                  <DiscountSummary order={printOrder} />
                  <div style={{ background: '#F5F5F4', padding: '6px 8px', borderRadius: 4, margin: '4px 0', border: '1px solid #E7E5E4' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: '#555', marginBottom: 2 }}>
                      <span>CGST ({halfRate}%):</span>
                      <span>₹{cgst.toFixed(2)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: '#555', marginBottom: 2 }}>
                      <span>SGST ({halfRate}%):</span>
                      <span>₹{sgst.toFixed(2)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, fontWeight: 700, borderTop: '1px dashed #D6D3D1', paddingTop: 2 }}>
                      <span>Total GST ({gstPercent}%):</span>
                      <span>₹{orderTax.toFixed(2)}</span>
                    </div>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15, fontWeight: 900, borderTop: '2px solid #000', borderBottom: '2px solid #000', padding: '8px 0', marginTop: 8 }}>
                    <span>TOTAL</span>
                    <span>₹{orderTotal.toFixed(2)}</span>
                  </div>
                </div>

                {/* THANK YOU MSG */}
                <div style={{ textAlign: 'center', fontSize: 11, fontWeight: 700, color: '#1C1917', paddingTop: 10, borderTop: '1.5px dashed #78716C' }}>
                  Thank You For Visiting OZKAFE ANASSA!
                </div>
              </div>

              {/* ACTION BUTTONS */}
              <div className="kitchen-print-actions">
                {bluetoothBill?.order === printOrder ? (
                  <a className="btn-solid kitchen-print-button" href={bluetoothBill.url}>
                    <Icon name="printer" /> Print Receipt
                  </a>
                ) : (
                  <button type="button" className="btn-solid kitchen-print-button" disabled={printRequested} onClick={() => printBill(printOrder)}>
                    <Icon name="printer" /> {printRequested ? 'Preparing receipt…' : 'Print Receipt'}
                  </button>
                )}
                {printError && <div role="alert">{printError} <button type="button" onClick={() => window.print()}>Use system printer</button></div>}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── KITCHEN CUSTOM BILL (PREVIOUS ORDER) MODAL ── */}
      {isCustomBillModalOpen && (
        <div className="admin-modal-overlay" onClick={() => setIsCustomBillModalOpen(false)}>
          <div
            className="admin-modal-box kds-custom-bill-dialog"
            role="dialog" aria-modal="true" aria-labelledby="kds-custom-bill-title"
            style={{
              maxWidth: 540,
              background: '#FFFFFF',
              borderRadius: 16,
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '1px solid #E5DFD7', paddingBottom: 14, marginBottom: 16 }}>
              <div>
                <h3 id="kds-custom-bill-title" style={{ margin: 0, fontSize: 18, fontWeight: 800, color: '#1A1410', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span><Icon name="receipt" /></span> + Add Custom Bill (Previous Order)
                </h3>
                <p style={{ margin: '4px 0 0', fontSize: 12, color: '#78716C', lineHeight: 1.4 }}>
                  Directly record counter or previous orders into Order History and Admin ledger. No kitchen prep queue required.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsCustomBillModalOpen(false)}
                style={{ background: 'none', border: 'none', fontSize: 20, cursor: 'pointer', color: '#78716C', padding: '0 4px' }}
               aria-label="Close">
                <Icon name="close" />
              </button>
            </div>

            <form onSubmit={handleSubmitCustomBill} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {/* 1. Order Date & Time */}
              <div style={{ background: '#FAF8F5', padding: '12px 14px', borderRadius: 10, border: '1px solid #E5DFD7' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <label style={{ margin: 0, fontSize: 12, fontWeight: 700, color: '#44403C', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span><Icon name="calendar" /></span> Order Date & Time (Previous or Current)
                  </label>
                  <button
                    type="button"
                    onClick={() => setCustomBillDateTime(getNowLocalDateTimeString())}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: '#8E402A',
                      fontSize: 11.5,
                      fontWeight: 700,
                      cursor: 'pointer',
                      padding: '2px 4px',
                      textDecoration: 'underline',
                    }}
                  >
                    Set to Now
                  </button>
                </div>
                <BillDateTime value={customBillDateTime} onChange={setCustomBillDateTime} max={getNowLocalDateTimeString()} className="kds-search-input" />
                <div style={{ fontSize: 11, color: '#78716C', marginTop: 4 }}>
                  Timestamp this bill for today, or backdate to any previous day/time.
                </div>
              </div>

              {/* 2. Customer Name & Table/Type */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10 }}>
                <div>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#44403C', marginBottom: 4 }}>
                    Table / Order Type
                  </label>
                  <select
                    value={customBillTable}
                    onChange={(e) => setCustomBillTable(e.target.value)}
                    className="kds-search-input"
                    style={{ width: '100%', cursor: 'pointer', fontWeight: 600 }}
                  >
                    <option value="Takeaway">Takeaway & In-Flat</option>
                    <option value="1">Table 1</option>
                    <option value="2">Table 2</option>
                    <option value="3">Table 3</option>
                    <option value="4">Table 4</option>
                    <option value="5">Table 5</option>
                    <option value="6">Table 6</option>
                    <option value="7">Table 7</option>
                    <option value="8">Table 8</option>
                    <option value="9">Table 9</option>
                    <option value="10">Table 10</option>
                  </select>
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#44403C', marginBottom: 4 }}>
                    Customer / Guest Name
                  </label>
                  <input
                    type="text"
                    value={customBillGuest}
                    onChange={(e) => setCustomBillGuest(e.target.value)}
                    placeholder="e.g. Rahul Sen"
                    className="kds-search-input"
                    style={{ width: '100%' }}
                  />
                </div>
              </div>

              {/* 3. Phone & Flat Number */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10 }}>
                <div>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#44403C', marginBottom: 4 }}>
                    Phone Number (Optional)
                  </label>
                  <input
                    type="tel"
                    value={customBillPhone}
                    onChange={(e) => setCustomBillPhone(e.target.value)}
                    placeholder="e.g. 9830012345"
                    className="kds-search-input"
                    style={{ width: '100%' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#44403C', marginBottom: 4 }}>
                    Flat / Apartment (Digits & Letters, e.g. 14B)
                  </label>
                  <input
                    type="text"
                    value={customBillFlat}
                    onChange={(e) => setCustomBillFlat(e.target.value)}
                    placeholder="e.g. 14B or Tower 2 - 14B"
                    className="kds-search-input"
                    style={{ width: '100%' }}
                  />
                </div>
              </div>

              {/* 4. Dishes / Bill Items */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <label style={{ margin: 0, fontSize: 12, fontWeight: 700, color: '#44403C' }}>
                    Dishes & Drinks on this Bill ({customBillItems.length})
                  </label>
                  <button
                    type="button"
                    onClick={handleAddCustomBillItem}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: '#8E402A',
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4,
                    }}
                  >
                    + Add Another Dish
                  </button>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, background: '#F8F6F2', padding: 12, borderRadius: 10, border: '1px solid #E5DFD7' }}>
                  {customBillItems.map((item, idx) => {
                    const menuItem = availableMenuItems.find((m) => m.id === item.id);
                    const sizes = menuItem?.sizes && menuItem.sizes.length > 0 ? menuItem.sizes : ['Regular'];

                    return (
                      <div
                        key={idx}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                          background: '#FFFFFF',
                          padding: 10,
                          borderRadius: 8,
                          border: '1px solid #E5DFD7',
                        }}
                      >
                        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: 8, alignItems: 'center' }}>
                          <SearchableDishPicker
                            items={availableMenuItems}
                            selectedId={item.id}
                            onSelect={(selectedDish) => {
                              handleUpdateCustomBillItem(idx, {
                                id: selectedDish.id,
                                name: selectedDish.name,
                                price: selectedDish.price,
                                category: selectedDish.category,
                                selectedSize: selectedDish.sizes?.[0] || 'Regular',
                              });
                            }}
                          />
                          {customBillItems.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveCustomBillItem(idx)}
                              style={{
                                background: '#FEE2E2',
                                color: '#DC2626',
                                border: '1px solid #FCA5A5',
                                borderRadius: 6,
                                width: 28,
                                height: 32,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                cursor: 'pointer',
                                fontWeight: 800,
                                fontSize: 13,
                              }}
                              title="Remove dish"
                             aria-label="Close">
                              <Icon name="close" />
                            </button>
                          )}
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                          <div style={{ flex: '1 1 100px', minWidth: 90 }}>
                            <label style={{ fontSize: 10, fontWeight: 700, color: '#78716C', textTransform: 'uppercase' }}>Portion</label>
                            <select
                              value={item.selectedSize}
                              onChange={(e) => handleUpdateCustomBillItem(idx, { selectedSize: e.target.value })}
                              style={{ width: '100%', minWidth: 0, height: 28, fontSize: 11.5, padding: '0 6px', marginTop: 2, cursor: 'pointer', borderRadius: 6, border: '1px solid #D6D3D1', background: '#FFF' }}
                            >
                              {sizes.map((s) => (
                                <option key={s} value={s}>{s}</option>
                              ))}
                            </select>
                          </div>

                          <div style={{ flex: '0 0 auto' }}>
                            <label style={{ fontSize: 10, fontWeight: 700, color: '#78716C', textTransform: 'uppercase' }}>Quantity</label>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 2 }}>
                              <button
                                type="button"
                                onClick={() => handleUpdateCustomBillItem(idx, { quantity: Math.max(1, item.quantity - 1) })}
                                style={{
                                  width: 26,
                                  height: 26,
                                  borderRadius: 4,
                                  border: '1px solid #D6D3D1',
                                  background: '#FAF8F5',
                                  fontWeight: 800,
                                  cursor: 'pointer',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                }}
                              >
                                -
                              </button>
                              <input
                                type="number"
                                min="1"
                                max="99"
                                value={item.quantity}
                                onChange={(e) => handleUpdateCustomBillItem(idx, { quantity: Math.max(1, parseInt(e.target.value) || 1) })}
                                style={{ width: 38, minWidth: 0, height: 26, textAlign: 'center', fontWeight: 700, padding: 0, borderRadius: 4, border: '1px solid #D6D3D1', background: '#FFF' }}
                              />
                              <button
                                type="button"
                                onClick={() => handleUpdateCustomBillItem(idx, { quantity: item.quantity + 1 })}
                                style={{
                                  width: 26,
                                  height: 26,
                                  borderRadius: 4,
                                  border: '1px solid #D6D3D1',
                                  background: '#FAF8F5',
                                  fontWeight: 800,
                                  cursor: 'pointer',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                }}
                              >
                                +
                              </button>
                            </div>
                          </div>

                          <div style={{ textAlign: 'right', flex: '0 0 auto' }}>
                            <label style={{ fontSize: 10, fontWeight: 700, color: '#78716C', textTransform: 'uppercase' }}>Total</label>
                            <div style={{ fontSize: 12.5, fontWeight: 800, color: '#8E402A', marginTop: 4 }}>
                              ₹{(item.price * item.quantity).toFixed(2)}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 5. Payment & Settlement Status */}
              <div style={{ background: '#FAF8F5', padding: '12px 14px', borderRadius: 10, border: '1px solid #E5DFD7' }}>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#44403C', marginBottom: 6 }}>
                  <Icon name="card" /> Payment
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '8px 12px',
                      borderRadius: 8,
                      border: `1.5px solid ${!customBillIsPaid ? '#8E402A' : '#E5DFD7'}`,
                      background: !customBillIsPaid ? '#FFF7ED' : '#FFFFFF',
                      cursor: 'pointer',
                      fontSize: 12,
                      fontWeight: 700,
                      color: !customBillIsPaid ? '#8E402A' : '#57534E',
                    }}
                  >
                    <input
                      type="radio"
                      name="paymentStatus"
                      checked={!customBillIsPaid}
                      onChange={() => setCustomBillIsPaid(false)}
                      style={{ accentColor: '#8E402A' }}
                    />
                    <span><Icon name="clock" /> Collect later</span>
                  </label>

                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '8px 12px',
                      borderRadius: 8,
                      border: `1.5px solid ${customBillIsPaid ? '#15803D' : '#E5DFD7'}`,
                      background: customBillIsPaid ? '#DCFCE7' : '#FFFFFF',
                      cursor: 'pointer',
                      fontSize: 12,
                      fontWeight: 700,
                      color: customBillIsPaid ? '#15803D' : '#57534E',
                    }}
                  >
                    <input
                      type="radio"
                      name="paymentStatus"
                      checked={customBillIsPaid}
                      onChange={() => setCustomBillIsPaid(true)}
                      style={{ accentColor: '#15803D' }}
                    />
                    <span><Icon name="check" /> Payment received</span>
                  </label>
                </div>

                {customBillIsPaid && (
                  <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontSize: 11.5, fontWeight: 600, color: '#44403C' }}>Payment Method:</span>
                    {(['Cash', 'UPI', 'Card'] as const).map((method) => (
                      <button
                        key={method}
                        type="button"
                        onClick={() => setCustomBillPaymentMethod(method)}
                        style={{
                          padding: '3px 10px',
                          borderRadius: 6,
                          fontSize: 11,
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: customBillPaymentMethod === method ? '1.5px solid #15803D' : '1px solid #D6D3D1',
                          background: customBillPaymentMethod === method ? '#15803D' : '#FFFFFF',
                          color: customBillPaymentMethod === method ? '#FFFFFF' : '#44403C',
                        }}
                      >
                        {method}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* 6. Live Bill Total */}
              {(() => {
                const subtotal = customBillItems.reduce((sum, it) => sum + (Number(it.price) || 0) * (Number(it.quantity) || 1), 0);
                const taxAmount = Number(((subtotal * kitchenSettings.gstPercent) / 100).toFixed(2));
                const total = subtotal + taxAmount;

                return (
                  <div style={{ background: '#2A2118', color: '#FFFFFF', padding: '12px 16px', borderRadius: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <div style={{ fontSize: 11.5, color: '#D6CEC3' }}>
                        Subtotal: ₹{subtotal.toFixed(2)} + GST {kitchenSettings.gstPercent}%: ₹{taxAmount.toFixed(2)}
                      </div>
                      <div style={{ fontSize: 11, color: '#A8A29E', marginTop: 2 }}>
                        {customBillItems.reduce((sum, it) => sum + (Number(it.quantity) || 1), 0)} items · Direct to History & Admin
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: 10.5, color: '#C59A6F', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                        Total Bill
                      </div>
                      <div style={{ fontSize: 18, fontWeight: 800, color: '#FAF8F5' }}>
                        ₹{total.toFixed(2)}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Footer Buttons */}
              <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
                <button
                  type="button"
                  onClick={() => setIsCustomBillModalOpen(false)}
                  style={{
                    flex: 1,
                    height: 42,
                    borderRadius: 8,
                    border: '1px solid #D6D3D1',
                    background: '#FAF8F5',
                    color: '#44403C',
                    fontWeight: 700,
                    fontSize: 13,
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingCustomBill || customBillItems.length === 0}
                  style={{
                    flex: 2,
                    height: 42,
                    borderRadius: 8,
                    border: 'none',
                    background: 'linear-gradient(135deg, #8E402A 0%, #A64E35 100%)',
                    color: '#FFFFFF',
                    fontWeight: 700,
                    fontSize: 13,
                    cursor: isSubmittingCustomBill ? 'not-allowed' : 'pointer',
                    boxShadow: '0 2px 8px rgba(142, 64, 42, 0.3)',
                    opacity: isSubmittingCustomBill ? 0.7 : 1,
                  }}
                >
                  <IconText>{isSubmittingCustomBill ? 'Recording Bill...' : '✓ Record Bill (To History & Admin)'}</IconText>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── CUSTOMIZABLE STAFF ACCOUNT DRAWER ── */}
      <AccountPanel
        isOpen={isAccountPanelOpen}
        onClose={() => setIsAccountPanelOpen(false)}
        user={currentUser}
        currentConsole="kitchen"
        onUpdateUser={(updated) => {
          setCurrentUser(updated);
          setStaffName(updated.name);
        }}
        onLogout={handleLogout}
      />
    </div>
  );
}
