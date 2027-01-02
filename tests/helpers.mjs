import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import ts from "typescript";
const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, "..");

export function fixture(role = "owner", overrides = {}, globals = {}) {
  const tableNames = [
    "stores",
    "staff",
    "tables",
    "orders",
    "orderItems",
    "menuItems",
    "categories",
    "serviceRequests",
    "billPayments",
    "chatRateLimits",
    "platformAdmins",
    "platformAuditLogs",
    "subscriptionRequests",
  ];
  const columnKeys = [
    "id", "storeId", "ownerId", "userId", "email", "role", "orderId", "tableId", "tableNumber",
    "channel", "queueLabel",
    "sessionToken", "currentSessionToken", "currentQrToken", "qrExpiresAt", "sessionStartedAt",
    "status", "kind", "paymentStatus", "totalAmount", "createdAt", "updatedAt", "slug", "logoUrl",
    "servingRequired", "deliveredAt", "billId", "transferRef", "name", "description", "imageUrl",
    "price", "isAvailable", "optionGroups", "selectedOptions", "requestKey", "categoryId", "sortOrder", "lastUsedAt", "windowKey", "count",
    "plan", "maxTables", "dailyAiLimit", "contactPhone", "address", "socialUrl", "storefrontPhotoPath", "storefrontPhotoPaths", "adminNotes",
    "statusReason", "reviewedBy", "reviewedAt",
    "subscriptionEndsAt", "disabledAt", "actorUserId", "actorEmail", "action", "targetStoreId", "detail",
    "requestedBy", "requestedPlan", "months", "amountCents", "provider", "providerRef", "slipPath",
    "transferredAt", "note", "reviewNote", "appliedStartsAt", "appliedEndsAt",
  ];
  const schema = Object.fromEntries(tableNames.map((name) => [name, Object.fromEntries([
    ...columnKeys.map((key) => [key, { key }]), ["tableName", name],
  ])]));
  const state = {
    stores: [
      { id: "shop-a", ownerId: "owner", slug: "cafe-a", status: "active", plan: "free", maxTables: 15, storefrontPhotoPaths: [] },
      { id: "shop-b", ownerId: "owner-b", slug: "cafe-b", status: "active", plan: "free", maxTables: 15, storefrontPhotoPaths: [] },
    ],
    staff: ["cashier", "kitchen"].includes(role) ? [{ id: "member-a", storeId: "shop-a", role, userId: role, email: "staff@example.com" }] : [],
    tables: [], orders: [], orderItems: [], menuItems: [], categories: [], serviceRequests: [], billPayments: [], chatRateLimits: [],
    platformAdmins: [], platformAuditLogs: [], subscriptionRequests: [],
  };
  const context = { user: role === "anonymous" ? null : { id: role, email: "STAFF@example.com", email_confirmed_at: "2026-01-01", is_anonymous: false }, state, writes: [] };
  const compareValues = (left, right) => {
    if (left == null || right == null) return null;
    const rightIsDate = typeof right?.getTime === "function";
    const leftIsDate = left instanceof Date;
    const a = leftIsDate ? left.getTime() : rightIsDate ? new Date(left).getTime() : left;
    const b = rightIsDate ? right.getTime() : leftIsDate ? new Date(right).getTime() : right;
    return [a, b];
  };
  const sortRows = (list, orderSpecs) => {
    const specs = (Array.isArray(orderSpecs) ? orderSpecs.flat() : [orderSpecs]).filter((s) => s && typeof s === "object" && s.key);
    if (!specs.length) return list;
    return [...list].sort((rowA, rowB) => {
      for (const spec of specs) {
        const pair = compareValues(rowA[spec.key], rowB[spec.key]);
        if (pair === null) continue;
        if (pair[0] === pair[1]) continue;
        const cmp = pair[0] < pair[1] ? -1 : 1;
        return spec.dir === "desc" ? -cmp : cmp;
      }
      return 0;
    });
  };
  const orm = {
    eq: (column, value) => row => row[column.key] === value,
    ne: (column, value) => row => row[column.key] !== value,
    isNull: column => row => row[column.key] == null,
    lt: (column, value) => row => { const pair = compareValues(row[column.key], value); return pair !== null && pair[0] < pair[1]; },
    gt: (column, value) => row => { const pair = compareValues(row[column.key], value); return pair !== null && pair[0] > pair[1]; },
    gte: (column, value) => row => { const pair = compareValues(row[column.key], value); return pair !== null && pair[0] >= pair[1]; },
    inArray: (column, values) => row => values.includes(row[column.key]),
    ilike: (column, pattern) => row => {
      const value = row[column.key];
      if (typeof value !== "string") return false;
      let regex = "^";
      for (let i = 0; i < pattern.length; i++) {
        const ch = pattern[i];
        if (ch === "\\" && i + 1 < pattern.length) {
          regex += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        } else if (ch === "%") {
          regex += ".*";
        } else if (ch === "_") {
          regex += ".";
        } else {
          regex += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        }
      }
      regex += "$";
      return new RegExp(regex, "is").test(value);
    },
    and: (...predicates) => row => predicates.filter(Boolean).every(fn => fn(row)),
    or: (...predicates) => row => predicates.filter(Boolean).some(fn => fn(row)),
    asc: c => ({ key: c.key, dir: "asc" }),
    desc: c => ({ key: c.key, dir: "desc" }),
    count: () => ({ agg: "count" }),
    sql: (strings, column, value) => strings.join("").includes("pg_advisory_xact_lock")
      ? { accountLock: column } : row => row[column.key]?.trim().toLowerCase() === value,
  };
  let nextId = 1;
  let txQueue = Promise.resolve();
  const Clock = globals.Date ?? Date;
  function database(data, inTransaction = false) {
    function rows(name, predicate = () => true, withItems = false) {
      return data[name].filter(predicate).map(row => structuredClone(withItems ? { ...row, items: data.orderItems.filter(item => item.orderId === row.id) } : row));
    }
    return {
      async $count(table, predicate = () => true) { return data[table.tableName].filter(predicate).length; },
      async execute(statement) {
        if (!statement.accountLock) throw new Error("Unexpected SQL in fixture");
        context.writes.push(["account-lock", statement.accountLock]);
      },
      query: Object.fromEntries(tableNames.map(name => [name, {
        findFirst: async ({ where, with: related } = {}) => rows(name, where, related?.items)[0],
        findMany: async ({ where, limit, orderBy, with: related } = {}) => sortRows(rows(name, where, related?.items), orderBy).slice(0, limit ?? Infinity),
      }])),
      select(fields) {
        let name, predicate, limit = Infinity, orderSpecs = [], groupCol = null;
        const q = {
          from: table => { name = table.tableName; return q; },
          where: p => { predicate = p; return q; },
          for: () => q,
          orderBy: (...specs) => { orderSpecs = specs; return q; },
          groupBy: col => { groupCol = col; return q; },
          limit: n => { limit = n; return q; },
          then: (resolve, reject) => {
            const matched = rows(name, predicate);
            if (groupCol) {
              const groups = new Map();
              for (const row of matched) {
                const gk = row[groupCol.key];
                if (!groups.has(gk)) groups.set(gk, []);
                groups.get(gk).push(row);
              }
              const aggregated = [...groups.values()].map(groupRows =>
                fields
                  ? Object.fromEntries(Object.entries(fields).map(([key, col]) => [
                      key,
                      col?.agg === "count" ? groupRows.length : groupRows[0][col.key],
                    ]))
                  : groupRows[0]
              );
              return Promise.resolve(aggregated.slice(0, limit)).then(resolve, reject);
            }
            const sorted = sortRows(matched, orderSpecs);
            const result = sorted.slice(0, limit).map(row =>
              fields
                ? Object.fromEntries(Object.entries(fields).map(([key, column]) => [
                    key,
                    column?.agg === "count" ? sorted.length : row[column.key],
                  ]))
                : row
            );
            return Promise.resolve(result).then(resolve, reject);
          },
        };
        return q;
      },
      update(table) { return { set: values => ({ where: predicate => {
        const execute = () => {
          context.writes.push(["update", table.tableName]);
          const targets = data[table.tableName].filter(predicate);
          const clonedValues = structuredClone(values);
          targets.forEach(row => Object.assign(row, clonedValues));
          return structuredClone(targets);
        };
        return { returning: async () => execute(), then: (resolve, reject) => Promise.resolve(execute()).then(resolve, reject) };
      } }) }; },
      insert(table) { return { values: values => {
        const execute = () => {
          context.writes.push(["insert", table.tableName]);
          const saved = (Array.isArray(values) ? values : [values]).map(row => structuredClone({
            id: "new-" + nextId++,
            ...(table.tableName === "billPayments" ? { createdAt: new Clock() } : {}),
            ...(table.tableName === "serviceRequests" ? { status: "pending", createdAt: new Clock(), resolvedAt: null } : {}),
            ...(table.tableName === "menuItems" ? { optionGroups: [] } : {}),
            ...(table.tableName === "orderItems" ? { status: "pending", selectedOptions: [] } : {}),
            ...(table.tableName === "orders" ? { channel: "dine_in", queueLabel: null, status: "pending", paymentStatus: "unpaid", servingRequired: false, deliveredAt: null, createdAt: new Clock(), updatedAt: new Clock() } : {}),
            ...(table.tableName === "stores" ? { status: "active", plan: "free", maxTables: 5, dailyAiLimit: 0, contactPhone: null, address: null, socialUrl: null, storefrontPhotoPath: null, storefrontPhotoPaths: [], adminNotes: null, statusReason: null, reviewedBy: null, reviewedAt: null, subscriptionEndsAt: null, createdAt: new Clock(), updatedAt: new Clock() } : {}),
            ...(table.tableName === "platformAdmins" ? { role: "super_admin", disabledAt: null, createdAt: new Clock() } : {}),
            ...(table.tableName === "platformAuditLogs" ? { detail: null, targetStoreId: null, createdAt: new Clock() } : {}),
            ...(table.tableName === "subscriptionRequests" ? { provider: "manual_promptpay", providerRef: null, slipPath: null, transferRef: null, transferredAt: null, note: null, status: "pending", reviewedBy: null, reviewedAt: null, reviewNote: null, appliedStartsAt: null, appliedEndsAt: null, createdAt: new Clock(), updatedAt: new Clock() } : {}),
            ...row,
          }));
          data[table.tableName].push(...saved); return structuredClone(saved);
        };
        return { returning: async () => execute(), then: (resolve, reject) => Promise.resolve(execute()).then(resolve, reject) };
      } }; },
      delete(table) { return { where: predicate => {
        const execute = () => { context.writes.push(["delete", table.tableName]); const targets = rows(table.tableName, predicate); data[table.tableName] = data[table.tableName].filter(row => !predicate(row)); return targets; };
        return { returning: async () => execute(), then: (resolve, reject) => Promise.resolve(execute()).then(resolve, reject) };
      } }; },
      transaction(fn) {
        const run = async () => {
          const draft = structuredClone(data);
          const result = await fn(database(draft, true));
          Object.assign(data, draft);
          return result;
        };
        if (inTransaction) return run();
        const result = txQueue.then(run, run);
        txQueue = result.then(() => undefined, () => undefined);
        return result;
      },
    };
  }
  const db = database(state), cache = new Map();
  const normalizedOverrides = { ...overrides };
  if (normalizedOverrides["@/utils/supabase/storage-io"]) {
    normalizedOverrides["@/utils/supabase/storage-io"] = {
      uploadPrivateStorageFile: async (_bucket, filePath) => filePath,
      createSignedStorageUrl: async (bucket, filePath) =>
        `https://example.supabase.co/storage/v1/object/sign/${bucket}/${filePath}?token=mock`,
      ...normalizedOverrides["@/utils/supabase/storage-io"],
    };
  }
  if (normalizedOverrides["@/utils/supabase/storage"]) {
    normalizedOverrides["@/utils/supabase/storage"] = {
      uploadPrivateStorageFile: async (_bucket, filePath) => filePath,
      createSignedStorageUrl: async (bucket, filePath) =>
        `https://example.supabase.co/storage/v1/object/sign/${bucket}/${filePath}?token=mock`,
      validatePrivateStoragePath: (value) => (value ? String(value) : null),
      validatePrivateStoragePaths: (value) => (Array.isArray(value) ? value.filter(Boolean).map(String) : []),
      resolveStorefrontPhotoPaths: (store) =>
        Array.isArray(store?.storefrontPhotoPaths) && store.storefrontPhotoPaths.length > 0
          ? [...store.storefrontPhotoPaths]
          : store?.storefrontPhotoPath
            ? [store.storefrontPhotoPath]
            : [],
      deletePrivateStorageFile: async () => true,
      removeStoragePaths: async () => undefined,
      isValidPrivateStoragePath: (filePath, ownerId) =>
        typeof filePath === "string" && filePath.startsWith(`${ownerId}/`),
      ...normalizedOverrides["@/utils/supabase/storage"],
    };
  }
  const dependencies = {
    "server-only": {}, "@/db": { db }, "@/db/schema": schema, "drizzle-orm": orm,
    // next/font only runs inside Next.js; pages importing app/fonts/* get a stand-in class name.
    "next/font/local": { default: () => ({ variable: "font-serif-thai", className: "" }) },
    "next/cache": { revalidatePath() {} },
    "@/utils/supabase/server": { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: context.user }, error: null }) } }) },
    "@/utils/supabase/admin": { createAdminClient() { throw new Error("Unexpected storage access in permission test"); } },
    ...normalizedOverrides,
  };
  function load(file) {
    if (!fs.existsSync(path.join(root, file)) && file.endsWith(".ts") && fs.existsSync(path.join(root, file + "x"))) file += "x";
    if (cache.has(file)) return cache.get(file);
    const exports = {}; cache.set(file, exports);
    const code = ts.transpileModule(fs.readFileSync(path.join(root, file), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    vm.runInNewContext(code, { exports, require: name => {
      if (name in dependencies) return dependencies[name];
      if (name.startsWith("@/")) return load(name.slice(2) + ".ts");
      if (name.startsWith(".")) return load(path.posix.join(path.posix.dirname(file), name + ".ts"));
      if (name === "sharp") return { default: require(name) }; // CommonJS default interop, using the real decoder.
      return require(name);
    }, console, Date, Request, Response, URL, URLSearchParams, File, FormData, AbortSignal, crypto: globalThis.crypto, process, setTimeout, clearTimeout, setInterval, clearInterval, ...globals }, { filename: file });
    return exports;
  }
  return { ...context, context, db, load, orm, schema };
}

export const request = (body, url = "http://localhost/api/test") => new Request(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
export const params = id => ({ params: Promise.resolve({ id }) });
