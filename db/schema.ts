import {
  pgTable,
  text,
  timestamp,
  numeric,
  integer,
  boolean,
  uuid,
  jsonb,
  pgEnum,
  unique,
  index,
  uniqueIndex,
  check,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";
import type { MenuOptionGroup, SelectedOrderOption } from "@/lib/menu-options";

// Enums
export const orderStatusEnum = pgEnum("order_status", [
  "pending",
  "preparing",
  "served",
  "completed",
  "cancelled",
]);

export const orderChannelEnum = pgEnum("order_channel", [
  "dine_in",
  "takeaway",
]);

export const paymentStatusEnum = pgEnum("payment_status", [
  "unpaid",
  "paid",
  "refunded",
]);

export const staffRoleEnum = pgEnum("staff_role", [
  "owner",
  "manager",
  "cashier",
  "kitchen",
]);

export const tableStatusEnum = pgEnum("table_status", [
  "available",
  "occupied",
  "reserved",
]);

export const storeStatusEnum = pgEnum("store_status", [
  "pending_review",
  "active",
  "suspended",
  "rejected",
]);

export const storePlanEnum = pgEnum("store_plan", [
  "free",
  "starter",
  "pro",
]);

export const platformAdminRoleEnum = pgEnum("platform_admin_role", [
  "super_admin",
  "ops_reviewer",
]);

export const subscriptionRequestStatusEnum = pgEnum("subscription_request_status", [
  "pending",
  "approved",
  "rejected",
  "cancelled",
]);

// 1. Stores (ร้านค้า)
export const stores = pgTable("stores", {
  id: uuid("id").defaultRandom().primaryKey(),
  ownerId: uuid("owner_id").notNull(), // maps to auth.users.id
  name: text("name").notNull(),
  slug: text("slug").unique(), // URL identifier เช่น scansip, cafe-amazon
  logoUrl: text("logo_url"),
  promptPayNumber: text("promptpay_number"),
  openingTime: text("opening_time").default("08:00"),
  closingTime: text("closing_time").default("18:00"),
  currency: text("currency").default("THB"),
  status: storeStatusEnum("status").default("active").notNull(),
  plan: storePlanEnum("plan").default("free").notNull(),
  maxTables: integer("max_tables").default(5).notNull(),
  dailyAiLimit: integer("daily_ai_limit").default(0).notNull(),
  contactPhone: text("contact_phone"),
  address: text("address"),
  socialUrl: text("social_url"),
  storefrontPhotoPath: text("storefront_photo_path"),
  storefrontPhotoPaths: text("storefront_photo_paths").array().notNull().default(sql`'{}'::text[]`),
  adminNotes: text("admin_notes"),
  statusReason: text("status_reason"),
  reviewedBy: uuid("reviewed_by"),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  subscriptionEndsAt: timestamp("subscription_ends_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex("stores_owner_id_unique").on(table.ownerId),
  index("stores_status_created_at_idx").on(table.status, table.createdAt),
  check("stores_max_tables_check", sql`${table.maxTables} >= 1 and ${table.maxTables} <= 50`),
  check("stores_daily_ai_limit_check", sql`${table.dailyAiLimit} >= 0 and ${table.dailyAiLimit} <= 100000`),
  check("stores_storefront_photo_paths_check", sql`cardinality(${table.storefrontPhotoPaths}) <= 5`),
]).enableRLS();

// 2. Categories (หมวดหมู่อาหาร/เครื่องดื่ม)
export const categories = pgTable("categories", {
  id: uuid("id").defaultRandom().primaryKey(),
  storeId: uuid("store_id")
    .references(() => stores.id, { onDelete: "cascade" })
    .notNull(),
  name: text("name").notNull(),
  sortOrder: integer("sort_order").default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("categories_store_id_idx").on(table.storeId),
]).enableRLS();

// 3. Menu Items (รายการอาหารและเครื่องดื่ม)
export const menuItems = pgTable("menu_items", {
  id: uuid("id").defaultRandom().primaryKey(),
  storeId: uuid("store_id")
    .references(() => stores.id, { onDelete: "cascade" })
    .notNull(),
  categoryId: uuid("category_id")
    .references(() => categories.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  description: text("description"),
  price: numeric("price", { precision: 10, scale: 2 }).notNull(),
  imageUrl: text("image_url"),
  isAvailable: boolean("is_available").default(true).notNull(),
  optionGroups: jsonb("option_groups").$type<MenuOptionGroup[]>().notNull().default(sql`'[]'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("menu_items_store_id_idx").on(table.storeId),
  index("menu_items_category_id_idx").on(table.categoryId),
  check("menu_items_price_check", sql`${table.price} >= 0`),
  check("menu_items_option_groups_check", sql`jsonb_typeof(${table.optionGroups}) = 'array'`),
]).enableRLS();

// 4. Tables (โต๊ะในร้าน)
export const tables = pgTable("tables", {
  id: uuid("id").defaultRandom().primaryKey(),
  storeId: uuid("store_id")
    .references(() => stores.id, { onDelete: "cascade" })
    .notNull(),
  tableNumber: integer("table_number").notNull(),
  status: tableStatusEnum("status").default("available").notNull(),
  // Stable bill round ID, independent of the renewable customer QR credential.
  currentSessionToken: text("current_session_token"),
  currentQrToken: text("current_qr_token"),
  qrExpiresAt: timestamp("qr_expires_at", { withTimezone: true }),
  sessionStartedAt: timestamp("session_started_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("tables_store_number_unique").on(table.storeId, table.tableNumber),
  index("tables_current_qr_token_idx").on(table.currentQrToken).where(sql`${table.currentQrToken} is not null`),
  index("tables_current_session_token_idx").on(table.currentSessionToken).where(sql`${table.currentSessionToken} is not null`),
]).enableRLS();

// Each receipt records one atomic payment, including later top-ups in the same round.
export const billPayments = pgTable("bill_payments", {
  id: uuid("id").defaultRandom().primaryKey(),
  storeId: uuid("store_id").references(() => stores.id, { onDelete: "cascade" }).notNull(),
  billId: text("bill_id").notNull(),
  method: text("method").$type<"cash" | "transfer">().notNull(),
  amountCents: integer("amount_cents").notNull(),
  receivedCents: integer("received_cents").notNull(),
  changeCents: integer("change_cents").notNull(),
  transferRef: text("transfer_ref"),
  receivedBy: uuid("received_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (payment) => [
  index("bill_payments_store_bill_idx").on(payment.storeId, payment.billId),
  index("bill_payments_store_created_at_idx").on(payment.storeId, payment.createdAt),
  uniqueIndex("bill_payments_store_transfer_ref_unique").on(payment.storeId, payment.transferRef).where(sql`${payment.transferRef} is not null`),
  check("bill_payments_amount_check", sql`${payment.amountCents} >= 0 and ${payment.receivedCents} >= ${payment.amountCents} and ${payment.changeCents} = ${payment.receivedCents} - ${payment.amountCents}`),
  check("bill_payments_method_check", sql`${payment.method} in ('cash', 'transfer') and (${payment.method} = 'cash' or ${payment.changeCents} = 0)`),
]).enableRLS();

// Persistent counters work across Vercel instances; no chat text is stored here.
export const chatRateLimits = pgTable("chat_rate_limits", {
  id: text("id").primaryKey(),
  windowKey: text("window_key").notNull(),
  count: integer("count").notNull(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }).notNull(),
}, (limit) => [check("chat_rate_limits_count_check", sql`${limit.count} >= 0`)]).enableRLS();

// 5. Orders (คำสั่งซื้อ)
export const orders = pgTable("orders", {
  id: uuid("id").defaultRandom().primaryKey(),
  storeId: uuid("store_id")
    .references(() => stores.id, { onDelete: "cascade" })
    .notNull(),
  tableId: uuid("table_id").references(() => tables.id, { onDelete: "set null" }),
  tableNumber: integer("table_number"), // Snapshot of table number
  channel: orderChannelEnum("channel").default("dine_in").notNull(),
  queueLabel: text("queue_label"),
  orderNumber: text("order_number").notNull(),
  sessionToken: text("session_token"), // Links order to a specific active table session
  requestKey: uuid("request_key"),
  requestHash: text("request_hash"),
  status: orderStatusEnum("status").default("pending").notNull(),
  paymentStatus: paymentStatusEnum("payment_status").default("unpaid").notNull(),
  paymentId: uuid("payment_id").references(() => billPayments.id),
  cancelledBy: uuid("cancelled_by"),
  cancelledByLabel: text("cancelled_by_label"),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancellationReason: text("cancellation_reason"),
  // New API opts in explicitly so an older deployment remains compatible during rollout.
  servingRequired: boolean("serving_required").default(false).notNull(),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  totalAmount: numeric("total_amount", { precision: 10, scale: 2 }).default("0").notNull(),
  customerNote: text("customer_note"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (order) => [
  index("orders_payment_id_idx").on(order.paymentId),
  index("orders_table_id_idx").on(order.tableId),
  index("orders_store_created_at_idx").on(order.storeId, order.createdAt),
  index("orders_store_channel_created_at_idx").on(order.storeId, order.channel, order.createdAt),
  index("orders_store_status_idx").on(order.storeId, order.status),
  index("orders_store_session_token_idx").on(order.storeId, order.sessionToken).where(sql`${order.sessionToken} is not null`),
  uniqueIndex("orders_request_key_unique").on(order.storeId, order.tableNumber, order.sessionToken, order.requestKey),
  check("orders_total_amount_check", sql`${order.totalAmount} >= 0`),
]).enableRLS();

// Requests belong to one QR round; they never mark a bill paid or close a table.
export const serviceRequests = pgTable("service_requests", {
  id: uuid("id").defaultRandom().primaryKey(),
  storeId: uuid("store_id").references(() => stores.id, { onDelete: "cascade" }).notNull(),
  tableId: uuid("table_id").references(() => tables.id, { onDelete: "cascade" }).notNull(),
  tableNumber: integer("table_number").notNull(),
  sessionToken: text("session_token").notNull(),
  kind: text("kind").$type<"assistance" | "bill">().notNull(),
  status: text("status").$type<"pending" | "resolved">().default("pending").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
}, (request) => [
  check("service_requests_kind_check", sql`${request.kind} in ('assistance', 'bill')`),
  check("service_requests_status_check", sql`${request.status} in ('pending', 'resolved')`),
  uniqueIndex("service_requests_pending_unique").on(request.tableId, request.sessionToken, request.kind).where(sql`${request.status} = 'pending'`),
  index("service_requests_store_status_idx").on(request.storeId, request.status, request.createdAt),
  index("service_requests_session_idx").on(request.tableId, request.sessionToken, request.createdAt),
]).enableRLS();

// 6. Order Items (รายการย่อยในคำสั่งซื้อ)
export const orderItems = pgTable("order_items", {
  id: uuid("id").defaultRandom().primaryKey(),
  orderId: uuid("order_id")
    .references(() => orders.id, { onDelete: "cascade" })
    .notNull(),
  menuItemId: uuid("menu_item_id")
    .references(() => menuItems.id, { onDelete: "set null" }),
  menuName: text("menu_name").notNull(), // Snapshot in case menu name changes
  unitPrice: numeric("unit_price", { precision: 10, scale: 2 }).notNull(),
  quantity: integer("quantity").default(1).notNull(),
  specialInstruction: text("special_instruction"),
  selectedOptions: jsonb("selected_options").$type<SelectedOrderOption[]>().notNull().default(sql`'[]'::jsonb`),
  status: text("status").$type<"pending" | "preparing" | "ready">().default("pending").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("order_items_order_id_idx").on(table.orderId),
  index("order_items_menu_item_id_idx").on(table.menuItemId),
  check("order_items_unit_price_check", sql`${table.unitPrice} >= 0`),
  check("order_items_quantity_check", sql`${table.quantity} > 0`),
  check("order_items_status_check", sql`${table.status} in ('pending', 'preparing', 'ready')`),
  check("order_items_selected_options_check", sql`jsonb_typeof(${table.selectedOptions}) = 'array'`),
]).enableRLS();

// 7. Staff (พนักงานร้าน)
export const staff = pgTable("staff", {
  id: uuid("id").defaultRandom().primaryKey(),
  storeId: uuid("store_id")
    .references(() => stores.id, { onDelete: "cascade" })
    .notNull(),
  userId: uuid("user_id"), // maps to auth.users.id if registered
  email: text("email").notNull(),
  name: text("name").notNull(),
  role: staffRoleEnum("role").default("cashier").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("staff_store_id_idx").on(table.storeId),
  index("staff_pending_email_idx").on(sql`lower(trim(${table.email}))`).where(sql`${table.userId} is null`),
  uniqueIndex("staff_user_id_unique").on(table.userId).where(sql`${table.userId} is not null`),
  uniqueIndex("staff_store_email_unique").on(table.storeId, sql`lower(trim(${table.email}))`),
]).enableRLS();

// 8. Platform Admins (ผู้ดูแลระบบแพลตฟอร์ม)
export const platformAdmins = pgTable("platform_admins", {
  userId: uuid("user_id").primaryKey(),
  email: text("email").notNull(),
  role: platformAdminRoleEnum("role").default("super_admin").notNull(),
  disabledAt: timestamp("disabled_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}).enableRLS();

// 9. Platform Audit Logs (บันทึกการดำเนินการของผู้ดูแลระบบ)
export const platformAuditLogs = pgTable("platform_audit_logs", {
  id: uuid("id").defaultRandom().primaryKey(),
  actorUserId: uuid("actor_user_id").notNull(),
  actorEmail: text("actor_email").notNull(),
  action: text("action").notNull(),
  targetStoreId: uuid("target_store_id").references(() => stores.id, { onDelete: "set null" }),
  detail: text("detail"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("platform_audit_logs_created_at_idx").on(table.createdAt),
  index("platform_audit_logs_store_idx").on(table.targetStoreId),
]).enableRLS();

// 10. Subscription Requests (คำขออัปเกรด/ต่ออายุแพ็กเกจ)
export const subscriptionRequests = pgTable("subscription_requests", {
  id: uuid("id").defaultRandom().primaryKey(),
  storeId: uuid("store_id")
    .references(() => stores.id, { onDelete: "cascade" })
    .notNull(),
  requestedBy: uuid("requested_by").notNull(),
  requestedPlan: storePlanEnum("requested_plan").notNull(),
  months: integer("months").notNull(),
  amountCents: integer("amount_cents").notNull(),
  provider: text("provider").default("manual_promptpay").notNull(),
  providerRef: text("provider_ref"),
  slipPath: text("slip_path"),
  transferRef: text("transfer_ref"),
  transferredAt: timestamp("transferred_at", { withTimezone: true }),
  note: text("note"),
  status: subscriptionRequestStatusEnum("status").default("pending").notNull(),
  reviewedBy: uuid("reviewed_by"),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  reviewNote: text("review_note"),
  appliedStartsAt: timestamp("applied_starts_at", { withTimezone: true }),
  appliedEndsAt: timestamp("applied_ends_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("subscription_requests_store_created_at_idx").on(table.storeId, table.createdAt),
  index("subscription_requests_status_created_at_idx").on(table.status, table.createdAt),
  uniqueIndex("subscription_requests_one_pending_per_store_unique")
    .on(table.storeId)
    .where(sql`${table.status} = 'pending'`),
  check("subscription_requests_plan_check", sql`${table.requestedPlan} in ('starter', 'pro')`),
  check("subscription_requests_months_check", sql`${table.months} in (1, 3, 12)`),
  check("subscription_requests_amount_cents_check", sql`${table.amountCents} > 0`),
  check("subscription_requests_provider_check", sql`${table.provider} in ('manual_promptpay', 'stripe', 'omise')`),
]).enableRLS();

// --- Relations ---

export const storesRelations = relations(stores, ({ many }) => ({
  categories: many(categories),
  menuItems: many(menuItems),
  tables: many(tables),
  orders: many(orders),
  staff: many(staff),
  billPayments: many(billPayments),
  serviceRequests: many(serviceRequests),
  platformAuditLogs: many(platformAuditLogs),
  subscriptionRequests: many(subscriptionRequests),
}));

export const categoriesRelations = relations(categories, ({ one, many }) => ({
  store: one(stores, {
    fields: [categories.storeId],
    references: [stores.id],
  }),
  menuItems: many(menuItems),
}));

export const menuItemsRelations = relations(menuItems, ({ one, many }) => ({
  store: one(stores, {
    fields: [menuItems.storeId],
    references: [stores.id],
  }),
  category: one(categories, {
    fields: [menuItems.categoryId],
    references: [categories.id],
  }),
  orderItems: many(orderItems),
}));

export const tablesRelations = relations(tables, ({ one, many }) => ({
  store: one(stores, {
    fields: [tables.storeId],
    references: [stores.id],
  }),
  orders: many(orders),
  serviceRequests: many(serviceRequests),
}));

export const ordersRelations = relations(orders, ({ one, many }) => ({
  store: one(stores, {
    fields: [orders.storeId],
    references: [stores.id],
  }),
  table: one(tables, {
    fields: [orders.tableId],
    references: [tables.id],
  }),
  payment: one(billPayments, {
    fields: [orders.paymentId],
    references: [billPayments.id],
  }),
  items: many(orderItems),
}));

export const billPaymentsRelations = relations(billPayments, ({ one, many }) => ({
  store: one(stores, {
    fields: [billPayments.storeId],
    references: [stores.id],
  }),
  orders: many(orders),
}));

export const serviceRequestsRelations = relations(serviceRequests, ({ one }) => ({
  store: one(stores, {
    fields: [serviceRequests.storeId],
    references: [stores.id],
  }),
  table: one(tables, {
    fields: [serviceRequests.tableId],
    references: [tables.id],
  }),
}));

export const orderItemsRelations = relations(orderItems, ({ one }) => ({
  order: one(orders, {
    fields: [orderItems.orderId],
    references: [orders.id],
  }),
  menuItem: one(menuItems, {
    fields: [orderItems.menuItemId],
    references: [menuItems.id],
  }),
}));

export const staffRelations = relations(staff, ({ one }) => ({
  store: one(stores, {
    fields: [staff.storeId],
    references: [stores.id],
  }),
}));

export const platformAuditLogsRelations = relations(platformAuditLogs, ({ one }) => ({
  targetStore: one(stores, {
    fields: [platformAuditLogs.targetStoreId],
    references: [stores.id],
  }),
}));

export const subscriptionRequestsRelations = relations(subscriptionRequests, ({ one }) => ({
  store: one(stores, {
    fields: [subscriptionRequests.storeId],
    references: [stores.id],
  }),
}));
