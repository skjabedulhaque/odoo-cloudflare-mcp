# 🔗 odoo-cloudflare-mcp

> **Connect Claude.ai to any Odoo CMS — manage blogs, SEO, pages & more via natural language.**  
> Deployed on Cloudflare Workers. No Python. No local setup. Just deploy and talk.

![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?style=flat&logo=cloudflare&logoColor=white)
![MCP](https://img.shields.io/badge/MCP-HTTP%20Streamable-6BA54A?style=flat)
![Claude.ai](https://img.shields.io/badge/Claude.ai-Compatible-orange?style=flat)
![JavaScript](https://img.shields.io/badge/Language-JavaScript-yellow?style=flat&logo=javascript)
![License](https://img.shields.io/badge/License-MIT-blue?style=flat)

---

## 🤔 What Is This?

Most Odoo MCP servers require Python, uvx, local installation, and complex config.

**This one doesn't.**

`odoo-cloudflare-mcp` runs on **Cloudflare Workers** — meaning it's:
- 🌍 Remote (accessible from anywhere, including Claude.ai)
- ⚡ Always on (no local machine needed)
- 🔒 Secure (API key auth, no exposed credentials)
- 🚀 Free to deploy (Cloudflare Workers free tier)

Just deploy once → connect to Claude.ai → start managing your Odoo in plain English.

---

## ✨ What Can You Do?

Once connected, you can talk to Claude like this:

```
"Write a blog post about gold prices and publish it"
"Update the meta title and description for my homepage"
"Find all posts missing schema markup"
"Show me posts with no cover image"
"Bulk update SEO for all calculator pages"
"Purge Cloudflare cache for these 5 URLs"
"Submit my sitemap to Google Search Console"
```

**No code. No dashboard. Just natural language.**

---

## 🛠 Features

### 📝 Blog & Content Management
- Create, update, publish, unpublish blog posts
- Bulk patch multiple posts at once
- Schedule posts for future publishing
- Move posts between categories
- Upload cover images from URL

### 🔍 SEO Tools
- Bulk update meta title, description, keywords
- Find posts missing SEO, schema, cover image, internal links
- Detect duplicate meta tags
- Auto-generate missing meta descriptions
- Full site SEO audit

### 📊 Schema & Structured Data
- Inject JSON-LD schema into posts and pages
- Validate schema markup
- Bulk schema find & replace

### ☁️ Cloudflare Integration
- Purge cache (specific URLs or entire zone)
- Manage DNS records
- Deploy and patch Workers
- Manage KV namespaces
- Get traffic analytics

### 🔎 Google Search Console
- Request indexing for URLs
- Get top pages, queries, impressions
- Submit sitemaps
- Check crawl status

### 📈 Bing Webmaster Tools
- Submit URLs to Bing
- Get keyword stats
- Manage sitemaps

### 🗃 Odoo Direct Access
- Search, create, update, delete any Odoo model record
- Execute custom Python code
- Access any model fields

---

## 🚀 Deploy in 5 Minutes

### Prerequisites
- Cloudflare account (free)
- Odoo instance with API access
- Node.js installed

### Step 1 — Clone & Install

```bash
git clone https://github.com/skjabedulhaque/odoo-cloudflare-mcp.git
cd odoo-cloudflare-mcp
npm install
```

### Step 2 — Configure

```bash
cp wrangler.example.toml wrangler.toml
```

Edit `wrangler.toml`:
```toml
name = "odoo-mcp"
main = "src/index.js"
compatibility_date = "2024-01-01"
```

### Step 3 — Add Secrets

```bash
wrangler secret put ODOO_URL
# Enter: https://your-odoo-instance.com

wrangler secret put ODOO_API_KEY
# Enter: your-odoo-api-key

wrangler secret put ODOO_DB
# Enter: your-database-name
```

### Step 4 — Deploy

```bash
wrangler deploy
```

Your MCP endpoint will be live at:
```
https://odoo-mcp.YOUR-SUBDOMAIN.workers.dev/mcp
```

### Step 5 — Connect to Claude.ai

1. Go to **Claude.ai → Settings → Integrations**
2. Click **Add Integration**
3. Enter your Worker URL: `https://odoo-mcp.YOUR-SUBDOMAIN.workers.dev/mcp`
4. Done ✅

---

## ⚙️ Transport

This server uses **HTTP Streamable** transport — the current MCP standard (SSE is deprecated as of MCP spec 2025-03-26).

Works with:
- Claude.ai (native MCP integration)
- n8n (HTTP Streamable transport)
- Any MCP-compatible client

---

## 📁 Project Structure

```
odoo-cloudflare-mcp/
├── src/
│   ├── index.js          # Main Worker entry point
│   ├── tools/
│   │   ├── blog.js       # Blog & content tools
│   │   ├── seo.js        # SEO audit tools
│   │   ├── cloudflare.js # CF API tools
│   │   ├── gsc.js        # Google Search Console
│   │   └── odoo.js       # Raw Odoo CRUD
│   └── utils/
│       └── fetch.js      # Auth helpers
├── wrangler.example.toml
├── package.json
└── README.md
```

---

## 🔐 Security

- All credentials stored as **Cloudflare Worker Secrets** (encrypted at rest)
- Never exposed in code or logs
- Odoo API key scoped to your instance only
- HTTPS enforced by Cloudflare

---

## 🆚 vs Other Odoo MCP Servers

| Feature | This Repo | ivnvxd/mcp-server-odoo |
|---|---|---|
| Transport | HTTP Streamable ✅ | Local stdio only |
| Deployment | Cloudflare Workers ✅ | Local machine required |
| Claude.ai compatible | ✅ | ❌ (needs local setup) |
| No Python required | ✅ | ❌ requires uvx/Python |
| Always online | ✅ | Only when your PC is on |
| Free hosting | ✅ CF free tier | ❌ |
| CMS-specific tools | ✅ 100+ tools | Basic CRUD only |

---

## 🤝 Contributing

PRs welcome! Especially for:
- New Odoo module support (eCommerce, HR, CRM)
- Additional GSC / analytics tools
- Better error handling
- Tests

---

## 👤 Author

**SK Jabedul Haque** — Founder, [currentaffair.today](https://www.currentaffair.today)  
Built this to automate an entire Odoo CMS using Claude.  
I really needed money but still trying to become a Full-Time Open-Sourcerer.

GitHub: [@skjabedulhaque](https://github.com/skjabedulhaque)

---

## 📄 License

MIT — free to use, modify, and distribute.

---

⭐ **If this saved you time, please star the repo. It means a lot.**
