/**
 * Odoo MCP Server
 * Connects Claude.ai to any Odoo website via Model Context Protocol (MCP)
 * Supports blog management, SEO, pages, menus, images, and generic Odoo queries
 *
 * Author: SK Jabedul Haque
 * License: MIT
 */

import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

const app = express();
app.use(express.json({ limit: '10mb' }));

// ─── Config ────────────────────────────────────────────────────────────────
const ODOO_BASE  = (process.env.ODOO_URL  || 'https://your-odoo-site.com').replace(/\/$/, '');
const ODOO_DB    =  process.env.ODOO_DB   || '';
const ODOO_USER  =  process.env.ODOO_USER || '';
const ODOO_PASS  =  process.env.ODOO_PASS || '';
const MCP_SECRET =  process.env.MCP_SECRET || '';

// ─── Optional: Cloudflare KV Activity Log ──────────────────────────────────
// Set CF_ACCOUNT_ID, CF_API_TOKEN, CF_KV_NAMESPACE_ID to enable activity logging
// Leave blank to disable (server works fine without it)
const CF_ACCOUNT_ID = process.env.CF_ACCOUNT_ID  || '';
const CF_API_TOKEN  = process.env.CF_API_TOKEN   || '';
const CF_KV_NS      = process.env.CF_KV_NAMESPACE_ID || '';
const LOG_TTL       = 259200; // 3 days in seconds

// ─── KV REST API (optional) ────────────────────────────────────────────────
const KV_BASE = () =>
  `https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/storage/kv/namespaces/${CF_KV_NS}`;

async function kvPut(key, value) {
  if (!CF_API_TOKEN || !CF_KV_NS) return;
  await fetch(`${KV_BASE()}/values/${encodeURIComponent(key)}?expiration_ttl=${LOG_TTL}`, {
    method: 'PUT',
    headers: { 'Authorization': `Bearer ${CF_API_TOKEN}`, 'Content-Type': 'text/plain' },
    body: JSON.stringify(value),
  });
}

async function kvList(prefix) {
  if (!CF_API_TOKEN || !CF_KV_NS) return [];
  const res  = await fetch(`${KV_BASE()}/keys?prefix=${encodeURIComponent(prefix)}&limit=100`, {
    headers: { 'Authorization': `Bearer ${CF_API_TOKEN}` },
  });
  const data = await res.json();
  return data.result || [];
}

async function kvGet(key) {
  if (!CF_API_TOKEN || !CF_KV_NS) return null;
  const res = await fetch(`${KV_BASE()}/values/${encodeURIComponent(key)}`, {
    headers: { 'Authorization': `Bearer ${CF_API_TOKEN}` },
  });
  if (!res.ok) return null;
  return await res.text();
}

// ─── Activity Log ──────────────────────────────────────────────────────────
async function writeLog(account, toolName, detail) {
  const ts  = Date.now();
  const key = `log:${ts}:${Math.random().toString(36).slice(2, 6)}`;
  const entry = {
    ts,
    time: new Date(ts).toISOString(),
    account,
    tool: toolName,
    detail,
  };
  await kvPut(key, entry);
  return entry;
}

async function readLog(hours = 72) {
  const since = Date.now() - hours * 3600 * 1000;
  const keys  = await kvList('log:');
  const entries = [];
  for (const k of keys) {
    const ts = parseInt(k.name.split(':')[1]);
    if (ts < since) continue;
    const raw = await kvGet(k.name);
    if (raw) { try { entries.push(JSON.parse(raw)); } catch (_) {} }
  }
  return entries.sort((a, b) => b.ts - a.ts);
}

// ─── Odoo Session ──────────────────────────────────────────────────────────
let _sessionId = null;

async function getSession() {
  if (_sessionId) return _sessionId;
  const res = await fetch(`${ODOO_BASE}/web/session/authenticate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0', method: 'call', id: 1,
      params: { db: ODOO_DB, login: ODOO_USER, password: ODOO_PASS }
    })
  });
  const data = await res.json();
  if (!data.result?.uid)
    throw new Error(`Odoo auth failed: ${JSON.stringify(data.error || 'Unknown')}`);
  _sessionId = data.result.session_id;
  return _sessionId;
}

async function odoo(model, method, args = [], kwargs = {}) {
  const sid = await getSession();
  const res = await fetch(`${ODOO_BASE}/web/dataset/call_kw`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': `session_id=${sid}` },
    body: JSON.stringify({
      jsonrpc: '2.0', method: 'call', id: Date.now(),
      params: { model, method, args, kwargs }
    })
  });
  const data = await res.json();
  // Auto-refresh expired session
  if (data.error?.code === 100 || data.error?.message?.includes('session')) {
    _sessionId = null;
    return odoo(model, method, args, kwargs);
  }
  if (data.error)
    throw new Error(`Odoo RPC Error [${model}.${method}]: ${data.error.data?.message || JSON.stringify(data.error)}`);
  return data.result;
}

const ok  = (text) => ({ content: [{ type: 'text', text: typeof text === 'string' ? text : JSON.stringify(text, null, 2) }] });
const err = (e)    => ({ content: [{ type: 'text', text: `❌ Error: ${e.message}` }], isError: true });

// ─── MCP Server ─────────────────────────────────────────────────────────────
function buildMcpServer(account = 'default') {
  const server = new McpServer({ name: 'odoo-mcp', version: '1.0.0' });

  // ── ACTIVITY LOG ──────────────────────────────────────────────────────────
  server.tool('get_activity_log',
    'Get activity log for the last 3 days. Useful at session start to see what has already been done.',
    {},
    async () => {
      try {
        if (!CF_API_TOKEN || !CF_KV_NS) return ok('Activity log disabled — set CF_API_TOKEN and CF_KV_NAMESPACE_ID to enable.');
        const entries = await readLog(72);
        if (!entries.length) return ok('No activity in last 3 days.');
        return ok(entries.map(e => `[${e.time}] [${e.account}] ${e.tool}: ${JSON.stringify(e.detail)}`).join('\n'));
      } catch(e) { return err(e); }
    }
  );

  server.tool('log_task_done',
    'Manually log a completed task to the activity log.',
    {
      tool_name: z.string().describe('Task name, e.g. manual_faq_update'),
      summary:   z.string().describe('What was done, e.g. "Updated FAQs on post 45"'),
      post_id:   z.number().optional(),
    },
    async ({ tool_name, summary, post_id }) => {
      try {
        await writeLog(account, tool_name, { status: summary, post_id: post_id || null });
        return ok(`✅ Logged: ${summary}`);
      } catch(e) { return err(e); }
    }
  );

  // ── SITE INFO ─────────────────────────────────────────────────────────────
  server.tool('get_site_info',
    'Get overview stats: total pages, total posts, published/draft counts.',
    {},
    async () => {
      try {
        const [pages, posts, published] = await Promise.all([
          odoo('website.page', 'search_count', [[]]),
          odoo('blog.post',    'search_count', [[]]),
          odoo('blog.post',    'search_count', [[['website_published', '=', true]]]),
        ]);
        return ok({ site: ODOO_BASE, total_pages: pages, total_posts: posts, published_posts: published, draft_posts: posts - published });
      } catch(e) { return err(e); }
    }
  );

  // ── BLOG POSTS ────────────────────────────────────────────────────────────
  server.tool('list_blog_posts',
    'List blog posts with title, ID, status, and date.',
    {
      limit:  z.number().optional().default(20),
      status: z.enum(['all', 'published', 'draft']).optional().default('all'),
      search: z.string().optional().describe('Search by title keyword'),
    },
    async (args) => {
      try {
        const { limit, status, search } = args;
        const domain = [];
        if (status === 'published') domain.push(['website_published', '=', true]);
        if (status === 'draft')     domain.push(['website_published', '=', false]);
        if (search)                 domain.push(['name', 'ilike', search]);
        const posts = await odoo('blog.post', 'search_read', [domain], {
          fields: ['id', 'name', 'subtitle', 'website_published', 'write_date', 'blog_id'],
          limit, order: 'write_date desc',
        });
        return ok(posts);
      } catch(e) { return err(e); }
    }
  );

  server.tool('get_blog_post',
    'Get full content and SEO fields of a blog post by its ID.',
    { post_id: z.number() },
    async (args) => {
      try {
        const posts = await odoo('blog.post', 'read', [[args.post_id]], {
          fields: ['id', 'name', 'subtitle', 'content', 'website_meta_title',
                   'website_meta_description', 'website_meta_keywords',
                   'website_published', 'tag_ids', 'blog_id', 'write_date'],
        });
        if (!posts?.length) return ok('Post not found');
        return ok(posts[0]);
      } catch(e) { return err(e); }
    }
  );

  server.tool('create_blog_post',
    'Create a new blog post.',
    {
      title:            z.string(),
      subtitle:         z.string().optional(),
      content:          z.string().describe('HTML content of the post'),
      blog_id:          z.number().describe('Blog/category ID'),
      meta_title:       z.string().optional(),
      meta_description: z.string().optional(),
      meta_keywords:    z.string().optional(),
      publish:          z.boolean().optional().default(false),
    },
    async (args) => {
      try {
        const { title, subtitle, content, blog_id, meta_title, meta_description, meta_keywords, publish } = args;
        const post_id = await odoo('blog.post', 'create', [{
          name: title, subtitle: subtitle || '', content, blog_id,
          website_meta_title:       meta_title       || title,
          website_meta_description: meta_description || '',
          website_meta_keywords:    meta_keywords    || '',
          website_published:        publish,
        }]);
        return ok({ success: true, post_id, message: `Post "${title}" created (ID: ${post_id}). ${publish ? 'Published ✅' : 'Saved as draft 📝'}` });
      } catch(e) { return err(e); }
    }
  );

  server.tool('update_blog_post',
    'Update content, SEO fields, or publish status of an existing blog post.',
    {
      post_id:          z.number(),
      title:            z.string().optional(),
      subtitle:         z.string().optional(),
      content:          z.string().optional(),
      meta_title:       z.string().optional(),
      meta_description: z.string().optional(),
      meta_keywords:    z.string().optional(),
      publish:          z.boolean().optional(),
    },
    async (args) => {
      try {
        const { post_id, ...rest } = args;
        const map = {
          title:            'name',
          subtitle:         'subtitle',
          content:          'content',
          meta_title:       'website_meta_title',
          meta_description: 'website_meta_description',
          meta_keywords:    'website_meta_keywords',
          publish:          'website_published',
        };
        const values = {};
        for (const [k, v] of Object.entries(rest)) {
          if (v !== undefined && map[k]) values[map[k]] = v;
        }
        if (!Object.keys(values).length) return ok('No fields provided to update.');
        await odoo('blog.post', 'write', [[post_id], values]);
        return ok(`✅ Post ${post_id} updated: ${Object.keys(values).join(', ')}`);
      } catch(e) { return err(e); }
    }
  );

  server.tool('delete_blog_post',
    'Permanently delete a blog post. Requires confirm: true.',
    { post_id: z.number(), confirm: z.literal(true) },
    async (args) => {
      try {
        await odoo('blog.post', 'unlink', [[args.post_id]]);
        return ok(`🗑️ Post ${args.post_id} deleted permanently.`);
      } catch(e) { return err(e); }
    }
  );

  server.tool('list_blogs',
    'List all blog categories/channels.',
    {},
    async () => {
      try {
        const blogs = await odoo('blog.blog', 'search_read', [[]], {
          fields: ['id', 'name', 'website_published'],
        });
        return ok(blogs);
      } catch(e) { return err(e); }
    }
  );

  // ── PAGES ─────────────────────────────────────────────────────────────────
  server.tool('list_pages',
    'List all website pages with URL, SEO meta, and publish status.',
    {
      limit:  z.number().optional().default(50),
      search: z.string().optional().describe('Filter by name or URL'),
    },
    async (args) => {
      try {
        const domain = args.search
          ? [['|'], ['name', 'ilike', args.search], ['url', 'ilike', args.search]]
          : [];
        const pages = await odoo('website.page', 'search_read', [domain], {
          fields: ['id', 'name', 'url', 'website_published', 'is_homepage',
                   'website_meta_title', 'website_meta_description', 'write_date'],
          limit: args.limit, order: 'name asc',
        });
        return ok(pages);
      } catch(e) { return err(e); }
    }
  );

  server.tool('update_page_seo',
    'Update meta title, description, and keywords for a website page.',
    {
      page_id:          z.number(),
      meta_title:       z.string().optional(),
      meta_description: z.string().optional(),
      meta_keywords:    z.string().optional(),
    },
    async (args) => {
      try {
        const values = {};
        if (args.meta_title)       values.website_meta_title       = args.meta_title;
        if (args.meta_description) values.website_meta_description = args.meta_description;
        if (args.meta_keywords)    values.website_meta_keywords    = args.meta_keywords;
        await odoo('website.page', 'write', [[args.page_id], values]);
        return ok(`✅ Page ${args.page_id} SEO updated`);
      } catch(e) { return err(e); }
    }
  );

  // ── MENUS ─────────────────────────────────────────────────────────────────
  server.tool('list_menus',
    'List all navigation menu items with hierarchy and URLs.',
    {},
    async () => {
      try {
        const menus = await odoo('website.menu', 'search_read',
          [[['website_id', '!=', false]]],
          { fields: ['id', 'name', 'url', 'parent_id', 'sequence', 'is_mega_menu'], order: 'sequence asc' }
        );
        return ok(menus);
      } catch(e) { return err(e); }
    }
  );

  // ── MEDIA / TAGS ──────────────────────────────────────────────────────────
  server.tool('list_images',
    'List images in the Odoo media library.',
    {
      limit:  z.number().optional().default(20),
      search: z.string().optional(),
    },
    async (args) => {
      try {
        const domain = args.search ? [['name', 'ilike', args.search]] : [];
        const images = await odoo('ir.attachment', 'search_read',
          [[...domain, ['mimetype', 'like', 'image/'], ['res_model', '=', 'website']]],
          { fields: ['id', 'name', 'mimetype', 'file_size', 'create_date', 'url'], limit: args.limit, order: 'create_date desc' }
        );
        return ok(images.map(img => ({ ...img, public_url: `${ODOO_BASE}/web/image/${img.id}` })));
      } catch(e) { return err(e); }
    }
  );

  server.tool('list_blog_tags',
    'List all blog tags with IDs and categories.',
    {},
    async () => {
      try {
        const tags = await odoo('blog.tag', 'search_read', [[]], { fields: ['id', 'name', 'category_id'] });
        return ok(tags);
      } catch(e) { return err(e); }
    }
  );

  // ── GENERIC ODOO ──────────────────────────────────────────────────────────
  server.tool('odoo_search',
    'Search any Odoo model. Advanced use — pass model name, domain, fields, and limit.',
    {
      model:  z.string().describe('Odoo model name, e.g. blog.post, website.page'),
      domain: z.string().optional().default('[]').describe('JSON domain filter'),
      fields: z.string().optional().default('["id","name"]').describe('JSON array of fields to return'),
      limit:  z.number().optional().default(10),
      order:  z.string().optional(),
    },
    async (args) => {
      try {
        const kwargs = { fields: JSON.parse(args.fields), limit: args.limit };
        if (args.order) kwargs.order = args.order;
        const records = await odoo(args.model, 'search_read', [JSON.parse(args.domain)], kwargs);
        return ok(records);
      } catch(e) { return err(e); }
    }
  );

  server.tool('odoo_write',
    'Update records on any Odoo model. Pass model, IDs (JSON array), and values (JSON object).',
    {
      model:  z.string(),
      ids:    z.string().describe('JSON array of record IDs, e.g. [42]'),
      values: z.string().describe('JSON object of fields to update, e.g. {"name":"New Title"}'),
    },
    async (args) => {
      try {
        await odoo(args.model, 'write', [JSON.parse(args.ids), JSON.parse(args.values)]);
        return ok(`✅ Updated ${args.model} records: ${args.ids}`);
      } catch(e) { return err(e); }
    }
  );

  return server;
}

// ─── Auth Middleware ───────────────────────────────────────────────────────
function checkSecret(req, res, next) {
  if (!MCP_SECRET) return next();
  const auth = req.headers['authorization'] || '';
  if (auth === `Bearer ${MCP_SECRET}`) return next();
  res.status(401).json({ error: 'Unauthorized — invalid or missing MCP_SECRET' });
}

// ─── MCP HTTP Endpoint ─────────────────────────────────────────────────────
app.all('/mcp', checkSecret, async (req, res) => {
  const account = new URL(req.url, 'http://localhost').searchParams.get('account') || 'default';

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => crypto.randomUUID(),
    onsessioninitialized: (id) => console.log(`[MCP] Session: ${id} | Account: ${account}`),
  });

  res.on('close', () => transport.close().catch(() => {}));

  try {
    const server = buildMcpServer(account);
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    console.error('[MCP] Error:', e.message);
    if (!res.headersSent) res.status(500).json({ error: e.message });
  }
});

// ─── Health Check ──────────────────────────────────────────────────────────
app.get('/', (req, res) => {
  res.json({
    service:      'Odoo MCP Server',
    status:       'running',
    mcp_endpoint: '/mcp',
    kv_logging:   CF_API_TOKEN && CF_KV_NS ? 'enabled' : 'disabled',
    tools: [
      'get_activity_log', 'log_task_done', 'get_site_info',
      'list_blogs', 'list_blog_posts', 'get_blog_post',
      'create_blog_post', 'update_blog_post', 'delete_blog_post',
      'list_pages', 'update_page_seo', 'list_menus',
      'list_images', 'list_blog_tags', 'odoo_search', 'odoo_write',
    ],
  });
});

// ─── Start ─────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`✅ Odoo MCP Server → http://localhost:${PORT}`);
  console.log(`   MCP endpoint:  http://localhost:${PORT}/mcp`);
  console.log(`   KV logging:    ${CF_API_TOKEN && CF_KV_NS ? '✅ Enabled' : '⚠️  Disabled (set CF vars to enable)'}`);
});
