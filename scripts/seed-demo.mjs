/**
 * Seed the Wovenly demo account (Milestone 7). See docs/06-demo-account.md.
 *
 * ⚠️  This script needs the Supabase SERVICE ROLE key, which bypasses
 * Row Level Security and can read/write every user's data. Run it
 * yourself, locally, once. NEVER commit the key, never put it in a
 * NEXT_PUBLIC_ variable, never paste it into chat, and remove it from
 * your shell history afterwards. The app itself never uses this key.
 *
 * Usage (all values from YOUR environment — nothing is hardcoded):
 *
 *   SUPABASE_URL=https://YOUR-PROJECT.supabase.co \
 *   SUPABASE_SERVICE_ROLE_KEY=... \
 *   DEMO_EMAIL=demo@example.com \
 *   DEMO_PASSWORD='a-strong-password-you-choose' \
 *   node scripts/seed-demo.mjs
 *
 * Idempotent-ish: re-running finds the existing demo user and the
 * existing seeded project (matched by name) and refreshes its files,
 * plan and version 1 instead of creating duplicates.
 */
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

const url = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const email = process.env.DEMO_EMAIL;
const password = process.env.DEMO_PASSWORD;

if (!url || !serviceKey || !email || !password) {
  console.error(
    "Missing env vars. Required: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DEMO_EMAIL, DEMO_PASSWORD.\nSee docs/06-demo-account.md.",
  );
  process.exit(2);
}
if (password.length < 12) {
  console.error("DEMO_PASSWORD must be at least 12 characters — it will be shared.");
  process.exit(2);
}

const supabase = createClient(url, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const PROJECT_NAME = "Brew & Bean — Demo Café";

const plan = {
  siteName: "Brew & Bean",
  tagline: "Slow coffee, baked fresh in Guwahati",
  audience: "Coffee lovers and remote workers looking for a calm café",
  summary:
    "A warm single-page café site with hero, menu highlights, story, opening hours and a visit section.",
  sections: [
    { name: "Hero", purpose: "Welcome and set the mood", content: "Headline, tagline and visit CTA" },
    { name: "Menu highlights", purpose: "Show best sellers", content: "Six items with prices" },
    { name: "Our story", purpose: "Build trust", content: "Short origin story" },
    { name: "Visit", purpose: "Convert to a visit", content: "Hours, location, contact" },
  ],
  design: {
    direction: "Warm cream and espresso brown, rounded cards, generous spacing",
    colors: [
      { name: "Cream", hex: "#FAF3E8", usage: "Background" },
      { name: "Espresso", hex: "#3B2416", usage: "Headings and footer" },
      { name: "Caramel", hex: "#C07A3A", usage: "Accents and prices" },
    ],
    typography: "Georgia serif headings, system sans body",
  },
  features: ["Menu with prices", "Opening hours", "WhatsApp ordering link"],
};

const files = [
  {
    path: "index.html",
    content: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Brew &amp; Bean — Slow coffee in Guwahati</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`,
  },
  {
    path: "src/main.tsx",
    content: `import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
`,
  },
  {
    path: "src/App.tsx",
    content: `import { Clock, Coffee, Croissant, MapPin, MessageCircle } from "lucide-react";

const MENU = [
  { name: "Assamese Masala Chai", price: "₹120", note: "Brewed slow with ginger and black pepper" },
  { name: "Cortado", price: "₹180", note: "Double shot, steamed milk, no fuss" },
  { name: "Cold Brew Tonic", price: "₹220", note: "18-hour cold brew over tonic and orange" },
  { name: "Butter Croissant", price: "₹150", note: "Baked in-house every morning" },
  { name: "Banana Walnut Loaf", price: "₹160", note: "Toasted, with salted butter" },
  { name: "Affogato", price: "₹240", note: "Vanilla gelato drowned in espresso" },
];

export default function App() {
  return (
    <main>
      <header className="hero">
        <p className="eyebrow">Guwahati · Est. 2024</p>
        <h1>Brew &amp; Bean</h1>
        <p className="tagline">Slow coffee, baked fresh — a calm corner to work, read and meet.</p>
        <a className="cta" href="#visit">Plan your visit</a>
      </header>

      <section className="section">
        <h2><Coffee size={22} /> Menu highlights</h2>
        <div className="grid">
          {MENU.map((item) => (
            <article key={item.name} className="card">
              <div className="card-head">
                <h3>{item.name}</h3>
                <span className="price">{item.price}</span>
              </div>
              <p>{item.note}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="section story">
        <h2><Croissant size={22} /> Our story</h2>
        <p>
          We started Brew &amp; Bean because Guwahati deserved a café that
          takes its time. Beans from Assam estates, bread from our own oven,
          and tables you can actually work at — fast Wi-Fi, plenty of plugs,
          no rush to leave.
        </p>
      </section>

      <section className="section" id="visit">
        <h2><MapPin size={22} /> Visit us</h2>
        <p><Clock size={16} /> Open every day, 8am – 10pm</p>
        <p>GS Road, Guwahati, Assam</p>
        <a className="cta" href="https://wa.me/910000000000">
          <MessageCircle size={16} /> Order on WhatsApp
        </a>
      </section>

      <footer>Brew &amp; Bean — woven with Wovenly</footer>
    </main>
  );
}
`,
  },
  {
    path: "src/styles.css",
    content: `:root {
  --cream: #faf3e8;
  --espresso: #3b2416;
  --caramel: #c07a3a;
  --ink: #4a382a;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  background: var(--cream);
  color: var(--ink);
  font-family: system-ui, -apple-system, sans-serif;
  line-height: 1.6;
}
.hero {
  text-align: center;
  padding: 5rem 1.5rem 4rem;
  background: linear-gradient(180deg, #f3e3cb, var(--cream));
}
.eyebrow {
  letter-spacing: 0.22em;
  text-transform: uppercase;
  font-size: 0.75rem;
  color: var(--caramel);
  font-weight: 700;
}
h1, h2, h3 { font-family: Georgia, serif; color: var(--espresso); }
h1 { font-size: clamp(2.6rem, 7vw, 4.5rem); margin: 0.4rem 0; }
.tagline { max-width: 34rem; margin: 0 auto 1.8rem; font-size: 1.1rem; }
.cta {
  display: inline-flex; align-items: center; gap: 0.5rem;
  background: var(--espresso); color: var(--cream);
  padding: 0.8rem 1.6rem; border-radius: 999px;
  text-decoration: none; font-weight: 600;
}
.cta:hover { background: var(--caramel); }
.section { max-width: 64rem; margin: 0 auto; padding: 3rem 1.5rem; }
.section h2 { display: flex; align-items: center; gap: 0.6rem; font-size: 1.9rem; }
.grid {
  display: grid; gap: 1rem;
  grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
}
.card {
  background: #fff; border: 1px solid #ead9c2; border-radius: 16px;
  padding: 1.2rem 1.3rem;
}
.card-head { display: flex; justify-content: space-between; align-items: baseline; }
.card h3 { margin: 0; }
.price { color: var(--caramel); font-weight: 700; }
.story p { max-width: 42rem; font-size: 1.05rem; }
footer {
  text-align: center; padding: 2.5rem 1rem;
  background: var(--espresso); color: var(--cream);
}
`,
  },
  {
    path: "package.json",
    content: JSON.stringify(
      {
        name: "brew-and-bean",
        private: true,
        version: "1.0.0",
        type: "module",
        scripts: { dev: "vite", build: "vite build", preview: "vite preview" },
        dependencies: {
          react: "^19.0.0",
          "react-dom": "^19.0.0",
          "lucide-react": "^0.460.0",
        },
      },
      null,
      2,
    ) + "\n",
  },
  {
    path: "README.md",
    content: `# Brew & Bean — demo café

Seeded demo project for Wovenly. Run with \`npm install\` then \`npm run dev\`
(the ZIP export adds the Vite tooling automatically).
`,
  },
];

function languageFor(path) {
  if (path.endsWith(".tsx") || path.endsWith(".ts")) return "typescript";
  if (path.endsWith(".css")) return "css";
  if (path.endsWith(".html")) return "html";
  if (path.endsWith(".json")) return "json";
  if (path.endsWith(".md")) return "markdown";
  return null;
}

async function findOrCreateDemoUser() {
  const { data: list, error: listError } =
    await supabase.auth.admin.listUsers({ perPage: 200 });
  if (listError) throw listError;
  const existing = list.users.find(
    (u) => u.email?.toLowerCase() === email.toLowerCase(),
  );
  if (existing) {
    console.log(`Demo user exists: ${email}`);
    return existing;
  }
  const { data, error } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: "Wovenly Demo" },
  });
  if (error) throw error;
  console.log(`Demo user created: ${email}`);
  return data.user;
}

async function main() {
  const user = await findOrCreateDemoUser();

  const { data: existingProjects, error: findError } = await supabase
    .from("projects")
    .select("id")
    .eq("owner_id", user.id)
    .eq("name", PROJECT_NAME)
    .limit(1);
  if (findError) throw findError;

  let projectId = existingProjects?.[0]?.id;
  const now = new Date().toISOString();
  if (!projectId) {
    projectId = randomUUID();
    const { error } = await supabase.from("projects").insert({
      id: projectId,
      owner_id: user.id,
      name: PROJECT_NAME,
      description: "Seeded demo project — explore the workspace, preview and AI chat.",
      prompt: "A café site with menu, timings and WhatsApp ordering",
      plan,
      status: "ready",
      updated_at: now,
    });
    if (error) throw error;
    console.log(`Project created: ${PROJECT_NAME}`);
  } else {
    const { error } = await supabase
      .from("projects")
      .update({ plan, status: "ready", updated_at: now })
      .eq("id", projectId);
    if (error) throw error;
    console.log(`Project refreshed: ${PROJECT_NAME}`);
  }

  const { error: deleteError } = await supabase
    .from("project_files")
    .delete()
    .eq("project_id", projectId);
  if (deleteError) throw deleteError;

  const { error: filesError } = await supabase.from("project_files").insert(
    files.map((f) => ({
      project_id: projectId,
      path: f.path,
      content: f.content,
      language: languageFor(f.path),
      updated_at: now,
    })),
  );
  if (filesError) throw filesError;

  const { error: versionError } = await supabase
    .from("project_versions")
    .upsert(
      {
        project_id: projectId,
        version_number: 1,
        summary: "Demo seed: Brew & Bean café site",
        snapshot: files,
        modified_paths: files.map((f) => f.path),
        created_by: user.id,
      },
      { onConflict: "project_id,version_number" },
    );
  if (versionError) throw versionError;

  console.log(
    `\nDone. Sign in as ${email} and open "${PROJECT_NAME}".\n` +
      "Next: set NEXT_PUBLIC_DEMO_EMAIL in Vercel (email only — never the password) and redeploy.\n" +
      "Rotate DEMO_PASSWORD whenever you stop sharing it: demo visitors can spend AI quota.",
  );
}

main().catch((error) => {
  console.error("Seed failed:", error.message ?? error);
  process.exit(1);
});
