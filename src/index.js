import { Hono } from "hono";

const app = new Hono();

app.get("/api/hello", (c) =>
  c.json({
    message: "Xin chào từ Cloudflare Worker!",
    time: new Date().toISOString(),
  })
);

// Mọi đường dẫn khác (không phải /api/*) do static assets trong ./public phục vụ.
export default app;
