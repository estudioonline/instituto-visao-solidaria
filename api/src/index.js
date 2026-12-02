// API do catálogo do Instituto Visão Solidária.
// Cloudflare Worker + D1 (banco) + KV (fotos).
//
// Rotas públicas:
//   GET  /api/catalog            produtos publicados, marcas e submarcas
//   GET  /img/:key               foto enviada pelo admin
//   POST /api/login              { email, password } -> { token, email }
// Rotas do admin (cabeçalho Authorization: Bearer <token>):
//   GET    /api/me
//   GET    /api/admin/data       produtos (todos), marcas, submarcas e histórico
//   POST   /api/admin/products   cria produto
//   PUT    /api/admin/products/:id
//   DELETE /api/admin/products/:id
//   POST   /api/admin/brands     { name }
//   POST   /api/admin/subbrands  { name, brand_id }
//   POST   /api/admin/images     corpo = arquivo de imagem -> { path }

const SESSION_HOURS = 12;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const STATUSES = ["draft", "published", "archived"];
const LOGIN_LIMIT = 10; // tentativas por IP a cada 15 minutos

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      const res = await route(request, env, url);
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status, cors);
      console.error(err);
      return json({ error: "Erro interno. Tente novamente." }, 500, cors);
    }
  },
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function route(request, env, url) {
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method;

  if (method === "GET" && path === "/") return json({ ok: true, service: "ivs-api" });
  if (method === "GET" && path === "/api/catalog") return catalog(env);
  if (method === "GET" && path.startsWith("/img/")) return image(env, decodeURIComponent(path.slice(5)));
  if (method === "POST" && path === "/api/login") return login(request, env);

  if (path === "/api/me" || path.startsWith("/api/admin/")) {
    const user = await requireAdmin(request, env);
    if (method === "GET" && path === "/api/me") return json({ email: user.email });
    if (method === "GET" && path === "/api/admin/data") return adminData(env);
    if (method === "POST" && path === "/api/admin/products") return createProduct(request, env, user);
    const m = path.match(/^\/api\/admin\/products\/([\w-]+)$/);
    if (m && method === "PUT") return updateProduct(request, env, user, m[1]);
    if (m && method === "DELETE") return deleteProduct(env, m[1]);
    if (method === "POST" && path === "/api/admin/brands") return createBrand(request, env);
    if (method === "POST" && path === "/api/admin/subbrands") return createSubbrand(request, env);
    if (method === "POST" && path === "/api/admin/images") return uploadImage(request, env);
  }
  throw new HttpError(404, "Rota não encontrada.");
}

// ---------- Público ----------

const PRODUCT_SELECT = `SELECT p.*, b.name AS brand_name, s.name AS subbrand_name
  FROM products p
  LEFT JOIN brands b ON b.id = p.brand_id
  LEFT JOIN subbrands s ON s.id = p.subbrand_id`;

function shapeProduct(p) {
  const { brand_name, subbrand_name, ...rest } = p;
  return {
    ...rest,
    price_on_request: !!p.price_on_request,
    brands: brand_name ? { name: brand_name } : null,
    subbrands: subbrand_name ? { name: subbrand_name } : null,
  };
}

async function catalog(env) {
  const [p, b, s] = await env.DB.batch([
    env.DB.prepare(`${PRODUCT_SELECT} WHERE p.status = 'published' ORDER BY p.created_at DESC`),
    env.DB.prepare("SELECT id, name FROM brands ORDER BY name"),
    env.DB.prepare("SELECT id, brand_id, name FROM subbrands ORDER BY name"),
  ]);
  return json(
    { products: p.results.map(shapeProduct), brands: b.results, subbrands: s.results },
    200,
    { "cache-control": "public, max-age=30" },
  );
}

async function image(env, key) {
  if (!/^[\w.-]{1,120}$/.test(key)) throw new HttpError(404, "Imagem não encontrada.");
  const { value, metadata } = await env.IMAGES.getWithMetadata(key, { type: "arrayBuffer" });
  if (!value) throw new HttpError(404, "Imagem não encontrada.");
  return new Response(value, {
    headers: {
      "content-type": metadata?.contentType || "application/octet-stream",
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
    },
  });
}

// ---------- Login ----------

async function login(request, env) {
  if (!env.ADMIN_PASSWORD || !env.ADMIN_EMAILS || !env.SESSION_SECRET) {
    throw new HttpError(503, "A senha da área administrativa ainda não foi configurada.");
  }
  const ip = request.headers.get("cf-connecting-ip") || "local";
  const rlKey = "rl:" + ip;
  const attempts = Number(await env.IMAGES.get(rlKey)) || 0;
  if (attempts >= LOGIN_LIMIT) throw new HttpError(429, "Muitas tentativas. Aguarde 15 minutos e tente de novo.");

  const body = await readJson(request);
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  const allowed = env.ADMIN_EMAILS.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  const ok = allowed.includes(email) && (await safeEqual(password, env.ADMIN_PASSWORD, env.SESSION_SECRET));
  if (!ok) {
    await env.IMAGES.put(rlKey, String(attempts + 1), { expirationTtl: 900 });
    throw new HttpError(401, "E-mail ou senha incorretos.");
  }
  const token = await signToken({ email, exp: Date.now() + SESSION_HOURS * 3600 * 1000 }, env.SESSION_SECRET);
  return json({ token, email });
}

async function requireAdmin(request, env) {
  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const payload = token && env.SESSION_SECRET ? await verifyToken(token, env.SESSION_SECRET) : null;
  const allowed = (env.ADMIN_EMAILS || "").split(",").map((e) => e.trim().toLowerCase());
  if (!payload || payload.exp < Date.now() || !allowed.includes(payload.email)) {
    throw new HttpError(401, "Sessão expirada. Entre novamente.");
  }
  return payload;
}

// ---------- Admin ----------

async function adminData(env) {
  const [p, b, s, h] = await env.DB.batch([
    env.DB.prepare(`${PRODUCT_SELECT} ORDER BY p.created_at DESC`),
    env.DB.prepare("SELECT * FROM brands ORDER BY name"),
    env.DB.prepare("SELECT * FROM subbrands ORDER BY name"),
    env.DB.prepare("SELECT * FROM inventory_movements ORDER BY created_at DESC LIMIT 200"),
  ]);
  return json({
    products: p.results.map(shapeProduct),
    brands: b.results,
    subbrands: s.results,
    movements: h.results.map((x) => ({ ...x, products: { name: x.product_name } })),
  });
}

function cleanProduct(body, partial) {
  const row = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  const text = (v, max) => (v == null || String(v).trim() === "" ? null : String(v).trim().slice(0, max));
  if (!partial || has("name")) {
    row.name = text(body.name, 120);
    if (!row.name) throw new HttpError(400, "Informe o nome do produto.");
  }
  if (!partial || has("category")) row.category = text(body.category, 80);
  if (!partial || has("brand_id")) row.brand_id = text(body.brand_id, 64);
  if (!partial || has("subbrand_id")) row.subbrand_id = text(body.subbrand_id, 64);
  if (!partial || has("description")) row.description = text(body.description, 2000);
  if (!partial || has("image_path")) row.image_path = text(body.image_path, 500);
  if (!partial || has("price")) {
    const v = body.price;
    row.price = v == null || v === "" ? null : Number(v);
    if (row.price != null && !(row.price >= 0 && row.price < 1e7)) throw new HttpError(400, "Preço inválido.");
  }
  if (!partial || has("price_on_request")) row.price_on_request = body.price_on_request ? 1 : 0;
  if (!partial || has("status")) {
    row.status = body.status || "draft";
    if (!STATUSES.includes(row.status)) throw new HttpError(400, "Status inválido.");
  }
  for (const k of ["stock_quantity", "minimum_stock"]) {
    if (!partial || has(k)) {
      row[k] = Number(body[k] ?? 0);
      if (!Number.isInteger(row[k]) || row[k] < 0) throw new HttpError(400, "Quantidade inválida.");
    }
  }
  return row;
}

function movement(env, user, product, type, before, after, now) {
  return env.DB.prepare(
    `INSERT INTO inventory_movements (id, product_id, product_name, movement_type, previous_quantity, new_quantity, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(crypto.randomUUID(), product.id, product.name, type, before, after, user.email, now);
}

async function createProduct(request, env, user) {
  const row = cleanProduct(await readJson(request), false);
  const now = new Date().toISOString();
  const product = { id: crypto.randomUUID(), ...row, created_at: now, updated_at: now };
  const cols = Object.keys(product);
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO products (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).bind(
      ...cols.map((c) => product[c]),
    ),
    movement(env, user, product, "cadastro", 0, product.stock_quantity, now),
  ]);
  return json({ id: product.id }, 201);
}

async function updateProduct(request, env, user, id) {
  const current = await env.DB.prepare("SELECT * FROM products WHERE id = ?").bind(id).first();
  if (!current) throw new HttpError(404, "Produto não encontrado.");
  const row = cleanProduct(await readJson(request), true);
  const now = new Date().toISOString();
  row.updated_at = now;
  const cols = Object.keys(row);
  const stmts = [
    env.DB.prepare(`UPDATE products SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE id = ?`).bind(
      ...cols.map((c) => row[c]),
      id,
    ),
  ];
  if (row.stock_quantity != null && row.stock_quantity !== current.stock_quantity) {
    const type = row.stock_quantity > current.stock_quantity ? "entrada" : "saída";
    stmts.push(movement(env, user, { id, name: row.name || current.name }, type, current.stock_quantity, row.stock_quantity, now));
  }
  await env.DB.batch(stmts);
  return json({ id });
}

async function deleteProduct(env, id) {
  const current = await env.DB.prepare("SELECT image_path FROM products WHERE id = ?").bind(id).first();
  if (!current) throw new HttpError(404, "Produto não encontrado.");
  await env.DB.prepare("DELETE FROM products WHERE id = ?").bind(id).run();
  if (current.image_path && !/^https?:/i.test(current.image_path)) await env.IMAGES.delete(current.image_path);
  return json({ ok: true });
}

async function createBrand(request, env) {
  const name = String((await readJson(request)).name || "").trim().slice(0, 80);
  if (!name) throw new HttpError(400, "Informe o nome da marca.");
  const dup = await env.DB.prepare("SELECT id FROM brands WHERE lower(name) = lower(?)").bind(name).first();
  if (dup) throw new HttpError(409, "Essa marca já existe.");
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO brands (id, name, created_at) VALUES (?, ?, ?)").bind(id, name, new Date().toISOString()).run();
  return json({ id }, 201);
}

async function createSubbrand(request, env) {
  const body = await readJson(request);
  const name = String(body.name || "").trim().slice(0, 80);
  const brandId = String(body.brand_id || "");
  if (!name || !brandId) throw new HttpError(400, "Informe a marca e o nome da submarca.");
  const brand = await env.DB.prepare("SELECT id FROM brands WHERE id = ?").bind(brandId).first();
  if (!brand) throw new HttpError(400, "Marca não encontrada.");
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO subbrands (id, brand_id, name, created_at) VALUES (?, ?, ?, ?)")
    .bind(id, brandId, name, new Date().toISOString())
    .run();
  return json({ id }, 201);
}

async function uploadImage(request, env) {
  const type = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const ext = IMAGE_TYPES[type];
  if (!ext) throw new HttpError(400, "Envie uma imagem JPG, PNG ou WebP.");
  const data = await request.arrayBuffer();
  if (!data.byteLength) throw new HttpError(400, "Imagem vazia.");
  if (data.byteLength > MAX_IMAGE_BYTES) throw new HttpError(413, "Imagem muito grande (máximo 5 MB).");
  const key = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
  await env.IMAGES.put(key, data, { metadata: { contentType: type } });
  return json({ path: key }, 201);
}

// ---------- Utilitários ----------

function corsHeaders(request, env) {
  const origin = request.headers.get("origin");
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((o) => o.trim());
  const h = {
    "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
    "access-control-allow-headers": "content-type, authorization",
    "access-control-max-age": "86400",
    vary: "origin",
  };
  if (origin && allowed.includes(origin)) h["access-control-allow-origin"] = origin;
  return h;
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

async function readJson(request) {
  try {
    return (await request.json()) || {};
  } catch {
    throw new HttpError(400, "Corpo da requisição inválido.");
  }
}

const enc = new TextEncoder();
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function signToken(payload, secret) {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(body));
  return `${body}.${b64url(sig)}`;
}

async function verifyToken(token, secret) {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), fromB64url(sig), enc.encode(body));
    return ok ? JSON.parse(new TextDecoder().decode(fromB64url(body))) : null;
  } catch {
    return null;
  }
}

// Compara a senha sem vazar tempo: compara os HMACs das duas strings.
async function safeEqual(a, b, secret) {
  const key = await hmacKey(secret);
  const [ha, hb] = await Promise.all([crypto.subtle.sign("HMAC", key, enc.encode(a)), crypto.subtle.sign("HMAC", key, enc.encode(b))]);
  const x = new Uint8Array(ha), y = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
