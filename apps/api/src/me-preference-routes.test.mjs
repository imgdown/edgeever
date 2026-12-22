import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { globSync, readFileSync } from "node:fs";
import { Hono } from "hono";
import { registerMePreferenceRoutes } from "./me-preference-routes.ts";

class SqliteD1PreparedStatement {
  constructor(db, sql, bindings = []) {
    this.db = db;
    this.sql = sql;
    this.bindings = bindings;
  }

  bind(...bindings) {
    return new SqliteD1PreparedStatement(this.db, this.sql, bindings);
  }

  async all() {
    return { results: this.db.query(this.sql).all(...this.bindings), success: true, meta: {} };
  }

  async first() {
    return this.db.query(this.sql).get(...this.bindings) ?? null;
  }

  async run() {
    this.db.query(this.sql).run(...this.bindings);
    return { success: true, meta: {} };
  }
}

class SqliteD1Database {
  constructor(db) {
    this.db = db;
  }

  prepare(sql) {
    return new SqliteD1PreparedStatement(this.db, sql);
  }

  async batch(statements) {
    return this.db.transaction(() => statements.map((statement) =>
      this.db.query(statement.sql).run(...statement.bindings)))();
  }
}

const userAuth = (actorId) => ({
  kind: "user",
  actorType: "user",
  actorId,
  username: "member",
  displayName: null,
  scopes: [],
  workspaceId: "ws_member",
  role: "member",
});

const createDatabaseEnvironment = () => {
  const sqlite = new Database(":memory:");
  for (const migration of globSync("migrations/*.sql").sort()) {
    sqlite.exec(readFileSync(migration, "utf8"));
  }
  sqlite.query("INSERT INTO workspaces (id, name, is_personal) VALUES (?, ?, 1)")
    .run("ws_member", "Member workspace");
  for (const [id, username] of [["usr_a", "alice"], ["usr_b", "bob"]]) {
    sqlite.query("INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)")
      .run(id, username, "hash");
  }
  return {
    sqlite,
    environment: { storage: { db: new SqliteD1Database(sqlite), resources: {} } },
  };
};

const createApp = ({ auth, isDemoMode = () => false } = {}) => {
  const app = new Hono();
  app.use("*", async (c, next) => {
    const current = typeof auth === "function" ? auth(c) : auth;
    if (current !== undefined) c.set("auth", current);
    await next();
  });
  registerMePreferenceRoutes(app, { isDemoMode });
  return app;
};

const storedValue = (sqlite, userId) =>
  sqlite.query("SELECT image_compression_enabled FROM users WHERE id = ?").get(userId).image_compression_enabled;

const putPreference = (app, environment, body) => app.request("/api/v1/me/image-compression", {
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
}, environment);

describe("me image compression preference", () => {
  test("reads null until the account saves a choice and persists both values", async () => {
    const { sqlite, environment } = createDatabaseEnvironment();
    const app = createApp({ auth: userAuth("usr_a") });

    const initial = await app.request("/api/v1/me/image-compression", {}, environment);
    expect(initial.status).toBe(200);
    expect(initial.headers.get("cache-control")).toBe("private, no-store");
    expect(await initial.json()).toEqual({ imageCompressionEnabled: null });
    expect(storedValue(sqlite, "usr_a")).toBeNull();

    const disabled = await putPreference(app, environment, { imageCompressionEnabled: false });
    expect(disabled.status).toBe(200);
    expect(await disabled.json()).toEqual({ imageCompressionEnabled: false });
    expect(storedValue(sqlite, "usr_a")).toBe(0);

    const afterDisable = await app.request("/api/v1/me/image-compression", {}, environment);
    expect(await afterDisable.json()).toEqual({ imageCompressionEnabled: false });

    const enabled = await putPreference(app, environment, { imageCompressionEnabled: true });
    expect(enabled.status).toBe(200);
    expect(await enabled.json()).toEqual({ imageCompressionEnabled: true });
    expect(storedValue(sqlite, "usr_a")).toBe(1);

    const afterEnable = await app.request("/api/v1/me/image-compression", {}, environment);
    expect(await afterEnable.json()).toEqual({ imageCompressionEnabled: true });
    sqlite.close();
  });

  test("keeps each account's preference separate", async () => {
    const { sqlite, environment } = createDatabaseEnvironment();
    const app = createApp({ auth: (c) => userAuth(c.req.header("x-test-user")) });

    const alice = await app.request("/api/v1/me/image-compression", {
      method: "PUT",
      headers: { "content-type": "application/json", "x-test-user": "usr_a" },
      body: JSON.stringify({ imageCompressionEnabled: false }),
    }, environment);
    expect(alice.status).toBe(200);

    const bobRead = await app.request("/api/v1/me/image-compression", { headers: { "x-test-user": "usr_b" } }, environment);
    expect(await bobRead.json()).toEqual({ imageCompressionEnabled: null });

    const bobWrite = await app.request("/api/v1/me/image-compression", {
      method: "PUT",
      headers: { "content-type": "application/json", "x-test-user": "usr_b" },
      body: JSON.stringify({ imageCompressionEnabled: true }),
    }, environment);
    expect(bobWrite.status).toBe(200);

    const aliceRead = await app.request("/api/v1/me/image-compression", { headers: { "x-test-user": "usr_a" } }, environment);
    expect(await aliceRead.json()).toEqual({ imageCompressionEnabled: false });
    expect(storedValue(sqlite, "usr_a")).toBe(0);
    expect(storedValue(sqlite, "usr_b")).toBe(1);
    sqlite.close();
  });

  test("keeps the preference local-only in demo mode", async () => {
    const { sqlite, environment } = createDatabaseEnvironment();
    const app = createApp({ auth: userAuth("usr_a"), isDemoMode: () => true });

    const read = await app.request("/api/v1/me/image-compression", {}, environment);
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual({ imageCompressionEnabled: null });

    const write = await putPreference(app, environment, { imageCompressionEnabled: false });
    expect(write.status).toBe(403);
    expect((await write.json()).error.code).toBe("demo_mode_restricted");
    expect(storedValue(sqlite, "usr_a")).toBeNull();
    sqlite.close();
  });

  test("rejects sessions without an account user id", async () => {
    const { sqlite, environment } = createDatabaseEnvironment();
    const accountlessApp = createApp({ auth: { ...userAuth(null), username: "owner", role: "owner" } });

    const read = await accountlessApp.request("/api/v1/me/image-compression", {}, environment);
    expect(read.status).toBe(403);
    expect((await read.json()).error.code).toBe("image_compression_unavailable");

    const write = await putPreference(accountlessApp, environment, { imageCompressionEnabled: false });
    expect(write.status).toBe(403);
    expect((await write.json()).error.code).toBe("image_compression_unavailable");

    const tokenApp = createApp({
      auth: {
        kind: "token",
        actorType: "token",
        actorId: "tok_1",
        username: null,
        displayName: null,
        scopes: ["read:memos", "write:memos"],
        workspaceId: "ws_member",
        role: "member",
      },
    });
    const tokenRead = await tokenApp.request("/api/v1/me/image-compression", {}, environment);
    expect(tokenRead.status).toBe(403);
    expect(storedValue(sqlite, "usr_a")).toBeNull();
    sqlite.close();
  });

  test("validates the request body", async () => {
    const { sqlite, environment } = createDatabaseEnvironment();
    const app = createApp({ auth: userAuth("usr_a") });

    for (const body of [{}, { imageCompressionEnabled: "false" }, { imageCompressionEnabled: null }]) {
      const response = await putPreference(app, environment, body);
      expect(response.status).toBe(400);
    }
    expect(storedValue(sqlite, "usr_a")).toBeNull();

    const malformed = await app.request("/api/v1/me/image-compression", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: "not json",
    }, environment);
    expect(malformed.status).toBe(400);
    sqlite.close();
  });

  test("returns 404 when the account row is missing", async () => {
    const { sqlite, environment } = createDatabaseEnvironment();
    const app = createApp({ auth: userAuth("usr_missing") });

    const response = await app.request("/api/v1/me/image-compression", {}, environment);
    expect(response.status).toBe(404);
    expect((await response.json()).error.code).toBe("not_found");
    sqlite.close();
  });
});