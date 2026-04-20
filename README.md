# Odoo MCP Server

> 🌐 Built & running in production at **[currentaffair.today](https://www.currentaffair.today)**

**Connect Claude.ai directly to your Odoo website** — manage blog posts, update SEO fields, list pages, search records, and more — all through natural language in Claude.ai, without ever opening a browser.

Built with the [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) SDK.

---

## ✨ What It Does

Once connected, you can say things like:

- *"Show me the last 10 published posts on my site"*
- *"Create a new blog post titled 'Best SIP Calculators 2026' in the Finance category and save it as draft"*
- *"Update the meta description of page ID 55"*
- *"Find all pages with 'calculator' in the URL"*
- *"List all blog categories"*

Claude handles the rest — no code, no browser, no manual Odoo navigation.

---

## 🛠 Available Tools

| Tool | Description |
|------|-------------|
| `get_site_info` | Site stats — total pages, posts, published/draft counts |
| `list_blogs` | List all blog categories |
| `list_blog_posts` | List posts with filters (published/draft, keyword search) |
| `get_blog_post` | Full content + SEO fields for a post |
| `create_blog_post` | Create a new post (with optional publish) |
| `update_blog_post` | Edit content, SEO fields, or publish status |
| `delete_blog_post` | Permanently delete a post (requires confirmation) |
| `list_pages` | All website pages with URLs and meta fields |
| `update_page_seo` | Update page meta title/description/keywords |
| `list_menus` | Navigation menu structure |
| `list_images` | Media library images |
| `list_blog_tags` | Blog tags with categories |
| `odoo_search` | Advanced: search any Odoo model |
| `odoo_write` | Advanced: update any Odoo record |
| `get_activity_log` | View recent tool activity (requires Cloudflare KV) |
| `log_task_done` | Manually log a completed task |

---

## 🚀 Setup

### Step 1 — Get Your Odoo API Key

1. Go to **Settings → Technical → API Keys** in your Odoo admin
2. Click **New**, name it (e.g. `Claude MCP Access`)
3. Copy the generated key — this is your `ODOO_PASS`

> If you don't see the Technical menu: **Settings → Activate Developer Mode**, then reload.

---

### Step 2 — Deploy to Railway (Free)

1. Fork this repo on GitHub
2. Go to [railway.app](https://railway.app) → **New Project → Deploy from GitHub Repo**
3. Select your fork
4. Go to **Variables** tab and add all env vars (see `.env.example`)
5. After deploy, copy your Railway URL (e.g. `https://odoo-mcp-production-xxxx.up.railway.app`)

**Alternative:** [Render.com](https://render.com) works the same way — free tier available.

---

### Step 3 — Connect to Claude.ai

1. Go to **Claude.ai → Settings → Integrations**
2. Click **Add MCP Server**
3. Fill in:
   - **Name:** My Odoo Site
   - **URL:** `https://your-railway-url.up.railway.app/mcp`
   - **Auth (Bearer Token):** your `MCP_SECRET` value
4. Save and start chatting!

---

## ⚙️ Environment Variables

Copy `.env.example` to `.env` and fill in your values:

```env
# Required
ODOO_URL=https://your-odoo-site.com
ODOO_DB=your_database_name
ODOO_USER=your@email.com
ODOO_PASS=your_api_key_or_password
MCP_SECRET=any_random_secret_string

# Optional — Cloudflare KV for activity logging
CF_ACCOUNT_ID=
CF_API_TOKEN=
CF_KV_NAMESPACE_ID=

PORT=3000
```

> ⚠️ Never commit your `.env` file to Git. Use environment variables in your hosting platform.

---

## 🐳 Docker (Optional)

```dockerfile
FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
EXPOSE 3000
CMD ["node", "server.js"]
```

```bash
docker build -t odoo-mcp .
docker run -p 3000:3000 --env-file .env odoo-mcp
```

---

## 🔒 Security

- Always set `MCP_SECRET` in production
- Use Odoo API Keys instead of your login password
- Never expose your `.env` file
- Railway and Render encrypt environment variables at rest

---

## 🐛 Troubleshooting

| Problem | Solution |
|---------|----------|
| `Odoo auth failed` | Check `ODOO_DB`, `ODOO_USER`, `ODOO_PASS` |
| `Unauthorized` | Make sure `MCP_SECRET` matches in Claude.ai |
| Tools not appearing | Check Railway deployment logs |
| Session expired | Server auto-reconnects — normal behavior |

---

## 📁 Project Structure

```
odoo-cloudflare-mcp/
├── server.js        ← Main MCP server
├── package.json     ← Dependencies
├── .env.example     ← Environment variable template
└── README.md        ← This file
```

---

## 🤝 Contributing

Pull requests welcome! If you add new Odoo tools or improve the server, feel free to open a PR.

---

## 📄 License

MIT — free to use, modify, and distribute.

---

**Built by [SK Jabedul Haque](https://github.com/skjabedulhaque)** — running in production at [currentaffair.today](https://www.currentaffair.today)
