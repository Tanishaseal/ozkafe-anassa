export type OrderStatus = 'received' | 'preparing' | 'ready' | 'served' | 'cancelled';

export interface MenuItem {
  id: string;
  name: string;
  subheading?: string;
  desc: string;
  price: number;
  img: string;
  category: string;
  categoryId: string;
  isVeg: boolean;
  isAvailable: boolean;
  stock?: number; // Portions left in stock (default: 10)
  sizes: string[];
  sizePriceMultiplier?: Record<string, number> | null;
  sortOrder?: number;
}

export interface Category {
  id: string;
  title: string;
  subtitle: string;
  emoji: string;
  heroLabel: string;
  iconSvg?: string;
  sortOrder: number;
  itemsCount?: number;
}

export interface MenuAddon {
  id: string;
  name: string;
  price: number;
  icon: string;
  tag: string;
  isAvailable: boolean;
}

export interface CartItem {
  syrupSelections?: string[][];
  id: string;
  cartKey: string;
  name: string;
  price: number;
  quantity: number;
  selectedSize?: string;
  category: string;
  isAddon?: boolean;
  icon?: string;
}

export interface OrderItem {
  id: string;
  name: string;
  price: number;
  quantity: number;
  selectedSize?: string;
  category?: string;
  isAddon?: boolean;
}

export interface Order {
  id: string;
  orderNumber: string;
  tableNumber: number | string;
  tableKey?: string;
  sessionId?: string; // Cryptographic session ID for customer isolation
  customerName: string;
  customerPhone: string;
  customerFlat?: string;
  idempotencyKey?: string;
  items: OrderItem[];
  subtotal: number;
  taxAmount: number;
  total: number;
  discountPercent?: number; // Percentage reduction on subtotal before tax.
  christmasOffer?: boolean;
  specialInstructions?: string;
  status: OrderStatus;
  isPaid?: boolean; // When true: bill has been settled / customer paid
  printedAt?: number;
  printedBy?: string;
  printedBeforeCashPayment?: boolean;
  paidAt?: number; // Unix timestamp ms when bill settled
  gatewayMethod?: 'UPI' | 'Card' | 'Net banking';
  settledBy?: string; // Name and title of staff member who settled the bill
  isDeleted?: boolean; // When true: order was deleted from active boards
  deletedBy?: 'admin' | 'kitchen' | string; // Actor who deleted the order
  deletedAt?: number; // Unix timestamp ms when deleted
  deletionReason?: string; // e.g. "Deleted by Admin"
  customerLat?: number;
  customerLng?: number;
  distanceMeters?: number;
  createdAt: number; // Unix timestamp ms
  updatedAt: number;
}

export interface TableSession {
  tableNumber: number;
  label: string;
  secretKey: string;
  isActive: boolean;
}

export interface CafeSettings {
  christmasOfferEnabled?: boolean;
  // ── 1. Store Identity & Status ──
  cafeName: string;
  tagline: string;
  address: string;
  contactPhone?: string;
  currencySymbol: string;
  gstPercent: number;
  isOpen: boolean;
  closedMessage?: string;
  adminPin: string;
  kitchenPin?: string;

  // ── 2. Geofencing & Anti-Prank Security Guard ──
  geofencingEnabled: boolean;
  cafeLatitude: number;
  cafeLongitude: number;
  geofenceRadiusMeters: number;
  allowTakeawayWithoutGeofence?: boolean;
  geofenceDevMode?: boolean; // When true: log distance & audit, but don't reject (testing)
  geofenceTestBypassCode?: string; // Secret code for bypass during QA / remote testing

  // ── 3. Table QR & Session Security ──
  tableKeyValidationStrict?: boolean; // When true: require valid QR key for table orders
  tableSessionTimeoutMinutes?: number; // Inactivity timeout in minutes (default 120)
  urlCleansingEnabled?: boolean; // Scrub ?key=... from address bar immediately
  sessionIsolationEnabled?: boolean; // Customer only sees their session orders

  // ── 4. Customer Ordering Experience ──
  requireCustomerPhone?: boolean; // Default true
  requireCustomerName?: boolean; // Default true
  allowCustomerFlatInput?: boolean; // Default true (for Anassa apartments)
  minOrderAmount?: number; // Minimum subtotal (default 0)
  maxItemsPerOrder?: number; // Max items limit (default 25)
  orderCooldownSeconds?: number; // Prevent spam/accidental clicks (default 10)

  // ── 5. Kitchen Display & KDS Timing ──
  kitchenSoundEnabled: boolean;
  autoAcceptOrders?: boolean; // Auto move 'received' -> 'preparing'
  warningTimeMinutes?: number; // KDS yellow highlight threshold (default 10)
  dangerTimeMinutes?: number; // KDS red highlight threshold (default 15)
  allowOrderCancellation?: boolean; // Kitchen reject button enabled (default true)
}

export interface InventoryItem {
  id: string;
  name: string;
  category: 'Dairy & Milks' | 'Coffee Beans' | 'Syrups & Flavors' | 'Bakery' | 'Packaging';
  currentStock: number;
  unit: string;
  minThreshold: number;
  costPerUnit?: number;
  status: 'in_stock' | 'low_stock' | 'out_of_stock';
  lastRestocked: number;
}

export interface StaffShift {
  id: string;
  email: string;
  lastLoginAt?: number;
  lastPanel?: 'admin' | 'kitchen';
  name: string;
  role: 'Head Barista' | 'Barista' | 'Pastry Chef' | 'Floor Lead' | 'Cashier' | 'Cafe Lead' | 'Operations Lead' | string;
  shift: 'Morning (07:30 - 15:30)' | 'Evening (14:30 - 22:30)' | 'All Day (10:00 - 19:00)' | string;
  status: 'on_duty' | 'break' | 'off_duty';
  phone: string;
  station: 'Espresso Bar' | 'Brew Bar & Teas' | 'Pastry & Kitchen' | 'Floor & POS' | string;
  avatarColor: string;
}

export type AuditAction = 
  | 'STAFF_ACTIVITY'
  | 'BILL_PRINTED'
  | 'PAYMENT_REFUND_REQUESTED'
  | 'AUTH_ADMIN_SUCCESS'
  | 'AUTH_OTP_SENT'
  | 'AUTH_AUDIT_ACCESS'
  | 'AUTH_ADMIN_FAILED'
  | 'AUTH_KITCHEN_SUCCESS'
  | 'AUTH_KITCHEN_FAILED'
  | 'AUTH_LOGOUT'
  | 'ORDER_CREATED'
  | 'ORDER_STATUS_CHANGED'
  | 'ORDER_REJECTED'
  | 'ORDER_DELETED'
  | 'ORDER_PURGED'
  | 'BILL_SETTLED'
  | 'RECEIPT_EDITED'
  | 'GEOFENCE_FAILED'
  | 'STOCK_TOGGLED'
  | 'MENU_ITEM_ADDED'
  | 'MENU_ITEM_UPDATED'
  | 'MENU_ITEM_DELETED'
  | 'TABLES_CONFIGURED'
  | 'SETTINGS_UPDATED'
  | 'SETTINGS_RESET';

export type AuditLogActor = 'customer' | 'kitchen' | 'admin' | 'system';

export type StaffRole = 'admin' | 'kitchen';

export interface StaffUserPreferences {
  theme?: 'light' | 'dark';
  soundEnabled?: boolean;
  defaultTab?: string;
}

export interface StaffUser {
  id: string;
  email: string;
  phone?: string;
  name: string;
  roles: StaffRole[];
  badge: string;
  masterPin: string; // 4-digit PIN
  hasCustomPin: boolean;
  avatarInitials: string;
  avatarColor?: string;
  preferences?: StaffUserPreferences;
  lastLoginAt?: number;
}

export interface AuditLog {
  id: string;
  timestamp: number; // Unix ms
  actor: 'customer' | 'kitchen' | 'admin' | 'system';
  action: AuditAction;
  details: string;
  ipAddress?: string;
  userAgent?: string;
}
