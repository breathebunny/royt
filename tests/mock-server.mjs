import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const FIXTURE_DIR = path.resolve("tests/fixtures");

function fixture(name) {
  return fs.readFileSync(path.join(FIXTURE_DIR, name), "utf8");
}

const BASE_PORT = 4317;

export const SCENARIOS = {
  happy: {
    identity: { status: 200, json: { kind: "t2", data: { name: "test_user", modhash: "testmodhash123", id: "u1" } } },
    redditSearch: { status: 200, html: fixture("reddit-search.html") },
    redditThread: { status: 200, json: fixture("reddit-thread.json") },
    arcticSearch: { status: 200, json: fixture("arctic-search.json") },
    arcticPost: { status: 200, json: fixture("arctic-post.json") },
    arcticTree: { status: 200, json: fixture("arctic-tree.json") },
  },
  empty: {
    identity: { status: 200, json: { kind: "t2", data: { name: "test_user", modhash: "testmodhash123" } } },
    redditSearch: {
      status: 200,
      html: '<!doctype html><html><head><title>reddit.com: search results</title></head><body><div class="listing search-result-listing"><div class="search-result-group"><div class="contents"></div></div></div></body></html>',
    },
    arcticSearch: { status: 200, json: { data: [] } },
  },
  error: {
    identity: { status: 200, json: { kind: "t2", data: { name: "test_user", modhash: "testmodhash123" } } },
    redditSearch: { status: 403, html: "<html><body>blocked by network security</body></html>" },
    arcticSearch: { status: 503, json: { error: "mirror down" } },
  },
  mirror: {
    identity: { status: 403, json: { message: "Forbidden" } },
    redditSearch: { status: 403, html: "<html><body>blocked</body></html>" },
    redditThread: { status: 403, html: "<html><body>blocked</body></html>" },
    arcticSearch: { status: 200, json: fixture("arctic-search.json") },
    arcticPost: { status: 200, json: fixture("arctic-post.json") },
    arcticTree: { status: 200, json: fixture("arctic-tree.json") },
  },
  threadError: {
    identity: { status: 200, json: { kind: "t2", data: { name: "test_user", modhash: "testmodhash123" } } },
    redditSearch: { status: 200, html: fixture("reddit-search.html") },
    redditThread: { status: 500, html: "<html><body>server error</body></html>" },
    arcticSearch: { status: 200, json: fixture("arctic-search.json") },
    arcticPost: { status: 500, json: { error: "down" } },
    arcticTree: { status: 500, json: { error: "down" } },
  },
  malformed: {
    identity: { status: 200, json: { kind: "t2", data: { name: "test_user", modhash: "testmodhash123" } } },
    redditSearch: { status: 200, html: fixture("reddit-search.html") },
    redditThread: { status: 200, html: "<html><body>not json</body></html>" },
    arcticSearch: { status: 200, json: fixture("arctic-search.json") },
    arcticPost: { status: 200, json: fixture("arctic-post.json") },
    arcticTree: { status: 200, json: fixture("arctic-tree.json") },
  },
};

export function createMockServer() {
  const state = {
    scenario: "happy",
    requests: [],
    server: null,
    port: BASE_PORT,
  };

  function scenario() {
    return SCENARIOS[state.scenario] || SCENARIOS.happy;
  }

  function send(res, route) {
    if (!route) {
      res.writeHead(500, { "content-type": "application/json", "access-control-allow-origin": "*" });
      res.end(JSON.stringify({ error: "No route configured" }));
      return;
    }
    if (route.delayMs) {
      setTimeout(() => send(res, Object.assign({}, route, { delayMs: 0 })), route.delayMs);
      return;
    }
    const body =
      route.json !== undefined
        ? typeof route.json === "string"
          ? route.json
          : JSON.stringify(route.json)
        : route.html || "";
    res.writeHead(route.status || 200, {
      "content-type": route.json !== undefined ? "application/json" : "text/html; charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "Content-Type, Authorization",
    });
    res.end(body);
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${state.port}`);
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      state.requests.push({
        method: req.method,
        path: url.pathname,
        search: url.search,
        body: body,
        at: Date.now(),
      });
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET, POST, OPTIONS",
          "access-control-allow-headers": "Content-Type, Authorization",
        });
        res.end();
        return;
      }

      const routes = scenario();

      if (url.pathname === "/api/me.json") return send(res, routes.identity);
      if (url.pathname === "/search/" || url.pathname === "/search") return send(res, routes.redditSearch);
      if (/^\/r\/[^/]+\/comments\/[^/]+\.json$/.test(url.pathname)) return send(res, routes.redditThread);
      if (/^\/r\/[^/]+\/comments\/[^/]+\/?$/.test(url.pathname)) {
        return send(res, {
          status: 200,
          html: "<!doctype html><html><body><div class='post'>Mirror page</div></body></html>",
        });
      }
      if (url.pathname === "/api/posts/search") return send(res, routes.arcticSearch || { status: 200, json: { data: [] } });
      if (url.pathname === "/api/posts/ids") return send(res, routes.arcticPost || { status: 404, json: { error: "not found" } });
      if (url.pathname === "/api/comments/tree") return send(res, routes.arcticTree || { status: 404, json: { error: "not found" } });
      if (url.pathname === "/reddit/search/comment/") return send(res, routes.pullpushComments || { status: 200, json: { data: [] } });
      if (url.pathname === "/api/morechildren" || url.pathname === "/api/morechildren.json") {
        return send(res, routes.moreChildren || {
          status: 200,
          json: {
            json: {
              errors: [],
              data: {
                things: [
                  {
                    kind: "t1",
                    data: {
                      id: "c9",
                      name: "t1_c9",
                      parent_id: "t1_c1",
                      author: "more_user",
                      body: "A comment loaded from morechildren.",
                      score: 3,
                      likes: null,
                      saved: false,
                      created_utc: 1704166000,
                      edited: false,
                      replies: "",
                    },
                  },
                ],
              },
            },
          },
        });
      }
      if (["/api/vote", "/api/save", "/api/unsave", "/api/report", "/api/del"].includes(url.pathname)) {
        return send(res, routes.write || { status: 200, json: {} });
      }
      if (url.pathname === "/api/comment") {
        if (routes.comment) return send(res, routes.comment);
        const params = new URLSearchParams(body);
        const parent = params.get("thing_id") || "t3_aaa111";
        const text = params.get("text") || "A brand new comment.";
        return send(res, {
          status: 200,
          json: {
            json: {
              errors: [],
              data: {
                things: [
                  {
                    kind: "t1",
                    data: {
                      id: "newcomment",
                      name: "t1_newcomment",
                      parent_id: parent,
                      author: "test_user",
                      body: text,
                      score: 1,
                      likes: true,
                      saved: false,
                      created_utc: Math.floor(Date.now() / 1000),
                      edited: false,
                      replies: "",
                    },
                  },
                ],
              },
            },
          },
        });
      }
      if (url.pathname === "/api/editusertext") return send(res, { status: 200, json: { json: { errors: [] } } });
      send(res, { status: 404, json: { error: "not found", path: url.pathname } });
    });
  });

  return {
    state,
    async start() {
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      state.port = server.address().port;
      state.server = server;
      return state.port;
    },
    async stop() {
      await new Promise((resolve) => server.close(resolve));
    },
    reset(scenarioName) {
      state.scenario = scenarioName;
      state.requests = [];
    },
    requests() {
      return state.requests;
    },
    findRequests(predicate) {
      return state.requests.filter(predicate);
    },
    get baseUrl() {
      return `http://127.0.0.1:${state.port}`;
    },
  };
}
