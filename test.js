const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const proxy = require("./proxy");

test("platform discovery", () => {
  assert.ok(
    proxy
      .candidates("", "win32", "C:\\Users\\A", "")
      .includes("C:\\Users\\A\\.local\\bin\\uv.exe"),
  );
  assert.ok(
    proxy
      .candidates("", "darwin", "/Users/a", "")
      .includes("/opt/homebrew/bin/uv"),
  );
  assert.ok(
    proxy
      .candidates("", "linux", "/home/a", "")
      .includes("/home/a/.local/bin/uv"),
  );
  assert.deepEqual(proxy.candidates("/custom/uv"), ["/custom/uv"]);
});

function setup(fail = false) {
  const data = {
    "bedrock.apiKey": "old",
    "bedrock.models": ["native"],
    "bedrock.region": "us-east-1",
    environmentVariables: [{ name: "OTHER", value: "ok" }],
  };
  const cfg = {
    get: (k) => data[k],
    inspect: (k) => ({ globalValue: data[k] }),
    update: async (k, v) => {
      data[k] = v;
    },
  };
  let secret, action, command, regionCommand;
  const status = { show() {} };
  const errors = [];
  const vscode = {
    ConfigurationTarget: { Global: 1 },
    QuickPickItemKind: { Separator: 1 },
    StatusBarAlignment: { Right: 1 },
    ProgressLocation: { Notification: 1 },
    workspace: {
      getConfiguration: () => cfg,
      onDidChangeConfiguration: () => {},
    },
    commands: {
      registerCommand: (name, fn) => {
        if (name.endsWith("switchProvider")) command = fn;
        if (name.endsWith("modelRegion")) regionCommand = fn;
      },
    },
    window: {
      createStatusBarItem: () => status,
      createQuickPick() {
        let change, accept, hide;
        return {
          onDidChangeValue(fn) {
            change = fn;
          },
          onDidAccept(fn) {
            accept = fn;
          },
          onDidHide(fn) {
            hide = fn;
          },
          async show() {
            if (vscode.window.query) change(vscode.window.query);
            const picked = await vscode.window.showQuickPick(this.items);
            if (!picked) return this.hide();
            this.selectedItems = [picked];
            accept();
          },
          hide() {
            hide();
          },
          dispose() {},
        };
      },
      showWarningMessage: () => {},
      showErrorMessage: (m) => errors.push(m),
      showInformationMessage: async () => undefined,
      showQuickPick: async (items) => items.find((i) => i.action === action),
      withProgress: (_, fn) => fn(),
    },
  };
  const load = Module._load;
  Module._load = (id, ...args) =>
    id === "vscode" ? vscode : load(id, ...args);
  delete require.cache[require.resolve("./extension")];
  const ext = require("./extension");
  Module._load = load;
  const ctx = {
    subscriptions: [],
    globalState: { get: () => proxy.version },
    globalStorageUri: { fsPath: "tmp" },
    secrets: {
      get: async () => secret,
      store: async (_, v) => {
        if (fail) throw Error();
        secret = v;
      },
    },
  };
  return {
    window: vscode.window,
    status,
    activate: () => ext.activate(ctx),
    data,
    errors,
    secret: () => secret,
    pick: (a) => {
      action = a;
      return a === "region" ? regionCommand() : command();
    },
    env: () =>
      Object.fromEntries(
        data.environmentVariables.map((e) => [e.name, e.value]),
      ),
  };
}

test("verified migration and legacy fallback", async () => {
  for (const fail of [false, true]) {
    const app = setup(fail);
    await app.activate();
    assert.equal(app.data["bedrock.apiKey"], fail ? "old" : undefined);
    assert.equal(app.secret(), fail ? undefined : "old");
    await app.pick("bedrock");
    assert.equal(app.env().AWS_BEARER_TOKEN_BEDROCK, "old");
    assert.equal(app.env().AWS_REGION, "us-east-1");
    await app.pick("subscription");
    assert.deepEqual(app.env(), { OTHER: "ok" });
    assert.deepEqual(app.errors, []);
  }
});
test("failed startup preserves native, success isolates key, restart and clean switch", async (t) => {
  const app = setup();
  app.data["proxy.models"] = [proxy.model];
  await app.activate();
  await app.pick("bedrock");
  const before = app.env();
  t.mock.method(proxy, "discover", async () => "/uv");
  t.mock.method(proxy, "healthy", async () => false);
  const start = t.mock.method(proxy, "start", async () => {
    throw Error("fail");
  });
  await app.pick("proxyModel");
  assert.deepEqual(app.env(), before);
  assert.equal(app.errors.length, 1);
  start.mock.mockImplementation(async () => ({
    child: {},
    url: "http://127.0.0.1:4500",
    token: "sk-" + "a".repeat(64),
  }));
  await app.pick("proxyModel");
  assert.equal(app.env().ANTHROPIC_MODEL, proxy.model);
  assert.equal(app.env().AWS_BEARER_TOKEN_BEDROCK, undefined);
  assert.equal(app.env().CLAUDE_CODE_USE_BEDROCK, undefined);
  await app.activate();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(start.mock.calls.at(-1).arguments[4].port, 4500);
  await app.pick("bedrock");
  assert.deepEqual(app.env(), before);
  assert.equal(app.errors.length, 1);
});
test(
  "Linux proxy process startup, authenticated probe and cleanup with a stand-in uv",
  { skip: process.platform !== "linux" },
  async (t) => {
    const fs = require("node:fs/promises");
    const dir = await fs.mkdtemp("/tmp/switcher-test-");
    const uv = dir + "/uv";
    await fs.writeFile(
      uv,
      `#!/usr/bin/env node
 const args=process.argv;
 const config=JSON.parse(require("fs").readFileSync(args[args.indexOf("--config")+1]));
 require("http").createServer((req,res)=>{
 if(req.headers.authorization!=="Bearer "+process.env.ERGO_MASTER_KEY)res.writeHead(401);
 res.end(JSON.stringify({data:[{id:config.model_list[0].model_name}]}))
 }).listen(Number(args.at(-1)),"127.0.0.1")
 `,
      { mode: 0o700 },
    );
    const result = await proxy.start(
      uv,
      dir,
      "test-only",
      "us-west-2",
      null,
      () => {},
    );
    try {
      assert.equal(await proxy.healthy(result.url, "wrong"), false);
      const config = await fs.readFile(
        dir + "/bedrock-" + new URL(result.url).port + ".yaml",
        "utf8",
      );
      assert.ok(
        !config.includes("test-only") && !config.includes(result.token),
      );
    } finally {
      const exit = require("events").once(result.child, "exit");
      proxy.stop(result.child);
      await exit;
      await fs.rm(dir, { recursive: true });
    }
  },
);

test("missing uv opens platform installer with confirmation", async (t) => {
  const app = setup();
  app.data["proxy.models"] = [proxy.model];
  await app.activate();
  t.mock.method(proxy, "discover", async () => undefined);
  let command, label;
  app.window.showQuickPick = async (items) => {
    if (items.some((i) => i.action === "proxyModel"))
      return items.find((i) => i.action === "proxyModel");
    label = items[0].label;
    return items[0];
  };
  app.window.showWarningMessage = async (_, opts) =>
    opts.modal ? "Install" : undefined;
  app.window.createTerminal = () => ({
    show() {},
    sendText: (c) => {
      command = c;
    },
  });
  await app.pick("proxyModel");
  assert.equal(
    label,
    "Install uv for " +
      { linux: "Linux", win32: "Windows", darwin: "macOS" }[process.platform],
  );
  assert.ok(
    command.includes(
      process.platform === "win32" ? "install.ps1" : "install.sh",
    ),
  );
  assert.deepEqual(app.env(), { OTHER: "ok" });
});

test("model region overrides and reset preserve the default and other models", async () => {
  const app = setup();
  await app.activate();
  app.data["bedrock.modelRegions"] = { other: "us-west-1" };
  const picker = app.window.showQuickPick;
  app.window.showQuickPick = (items) =>
    items[0].id ? items[0] : picker(items);
  app.window.showInputBox = async () => "ap-south-1";
  await app.pick("region");
  await app.pick("bedrock");
  assert.equal(app.env().AWS_REGION, "ap-south-1");
  app.window.showInputBox = async () => "";
  await app.pick("region");
  assert.equal(app.env().AWS_REGION, "us-east-1");
  assert.deepEqual(app.data["bedrock.modelRegions"], { other: "us-west-1" });
  assert.deepEqual(app.errors, []);
});

test("custom proxy uses selected model and override without Ergo defaults", async (t) => {
  const app = setup();
  const id = "openai.gpt-oss-20b-1:0";
  app.data["proxy.models"] = [id];
  app.data["bedrock.modelRegions"] = { [id]: "us-west-2" };
  await app.activate();
  t.mock.method(proxy, "discover", async () => "/uv");
  const start = t.mock.method(proxy, "start", async () => ({
    child: {},
    url: "http://127.0.0.1:4600",
    token: "sk-" + "b".repeat(64),
  }));
  await app.pick("proxyModel");
  assert.equal(start.mock.calls[0].arguments[7], id);
  assert.equal(start.mock.calls[0].arguments[3], "us-west-2");
  assert.equal(app.env().ANTHROPIC_DEFAULT_SONNET_MODEL, id);
  assert.equal(app.env().CLAUDE_CODE_MAX_CONTEXT_TOKENS, undefined);
  assert.equal(app.env().AWS_BEARER_TOKEN_BEDROCK, undefined);
  await app.pick("subscription");
  assert.deepEqual(app.env(), { OTHER: "ok" });
});
test("no default proxy models in provider or region picker", async () => {
  const app = setup();
  await app.activate();
  const menus = [];
  app.window.showQuickPick = async (items) => {
    menus.push(items);
    return items.find((i) => i.action === "region");
  };
  await app.pick("region");
  await app.pick("none");
  assert.equal(menus.length, 2);
  assert.ok(
    !menus
      .flat()
      .some((i) => i.action === "proxyModel" || /ergo/i.test(i.label)),
  );
});
test("provider groups, friendly names, ID search and status", async () => {
  const app = setup();
  const id = "global.anthropic.claude-haiku-4-5-20251001-v1:0";
  app.data["bedrock.models"] = [
    id,
    "global.anthropic.claude-sonnet-4-6",
    "global.anthropic.claude-opus-4-6-v1",
  ];
  app.data["proxy.models"] = [proxy.model, "openai.gpt-oss-120b-1:0"];
  await app.activate();
  let rows;
  app.window.showQuickPick = async (items) => {
    rows = items;
  };
  await app.pick("none");
  assert.deepEqual(
    rows.filter((i) => i.id).map((i) => i.label.split(") ")[1]),
    [
      "Claude Haiku 4.5",
      "Claude Sonnet 4.6",
      "Claude Opus 4.6",
      "Amazon Ergo 1.0",
      "GPT-OSS 120B",
    ],
  );
  assert.equal(rows.filter((i) => i.label.startsWith("$(check)")).length, 1);
  app.window.query = "20251001";
  app.window.showQuickPick = async (items) => {
    rows = items;
    return items.find((i) => i.id === id);
  };
  await app.pick("bedrock");
  assert.equal(rows.filter((i) => i.id).length, 1);
  assert.equal(app.status.text, "$(cloud) Claude Haiku 4.5");
  assert.ok(app.status.tooltip.includes(id));
});
test("add, edit connection, rename and remove through management", async (t) => {
  const app = setup();
  await app.activate();
  t.mock.method(proxy, "discover", async () => "/uv");
  let choices, inputs;
  app.window.showQuickPick = async (items) => {
    const key = choices.shift();
    if (key === undefined) return;
    return items.find(
      (i) =>
        i.action === key || i.type === key || i.id === key || i.value === key,
    );
  };
  app.window.showInputBox = async () => inputs.shift();
  app.window.showWarningMessage = async () => "Remove";
  choices = ["manage", "add", "proxy", "us-west-2"];
  inputs = ["custom", "My model"];
  await app.pick("manage");
  assert.deepEqual(app.data["proxy.models"], ["custom"]);
  assert.equal(app.data.modelNames.custom, "My model");
  assert.equal(app.data["bedrock.modelRegions"].custom, "us-west-2");
  choices = ["manage", "edit", "custom", "bedrock", ""];
  inputs = ["new-id", "Renamed"];
  await app.pick("manage");
  assert.deepEqual(app.data["bedrock.models"], ["native", "new-id"]);
  assert.deepEqual(app.data["proxy.models"], []);
  assert.deepEqual(app.data.modelNames, { "new-id": "Renamed" });
  choices = ["manage", "remove", "new-id"];
  await app.pick("manage");
  assert.deepEqual(app.data["bedrock.models"], ["native"]);
  assert.deepEqual(app.data.modelNames, {});
  assert.deepEqual(app.errors, []);
});
test("active edit rolls back if proxy startup fails", async (t) => {
  const app = setup();
  await app.activate();
  await app.pick("bedrock");
  t.mock.method(proxy, "discover", async () => "/uv");
  t.mock.method(proxy, "start", async () => {
    throw Error("offline");
  });
  const choices = ["manage", "edit", "native", "proxy", "us-west-2"];
  app.window.showQuickPick = async (items) => {
    const key = choices.shift();
    return items.find(
      (i) =>
        i.action === key || i.type === key || i.id === key || i.value === key,
    );
  };
  const inputs = ["new-id", "New name"];
  app.window.showInputBox = async () => inputs.shift();
  await app.pick("manage");
  assert.equal(app.errors.length, 1);
  assert.equal(app.env().ANTHROPIC_MODEL, "native");
  assert.deepEqual(app.data["bedrock.models"], ["native"]);
  assert.equal(app.data["proxy.models"], undefined);
  assert.equal(app.data.modelNames, undefined);
});

test("restart replaces a healthy proxy only after the new process starts", async (t) => {
  const app = setup();
  app.data["proxy.models"] = ["example"];
  await app.activate();
  t.mock.method(proxy, "discover", async () => "/uv");
  t.mock.method(proxy, "healthy", async () => true);
  const events = [];
  let count = 0;
  t.mock.method(proxy, "start", async () => {
    const child = ++count;
    events.push("start" + child);
    return {
      child,
      url: "http://127.0.0.1:" + (4000 + child),
      token: "sk-" + "b".repeat(64),
    };
  });
  t.mock.method(proxy, "stop", (child) => {
    if (child) events.push("stop" + child);
  });
  await app.pick("proxyModel");
  const choices = ["manage", "restart"];
  app.window.showQuickPick = async (items) => {
    const choice = choices.shift();
    return items.find((i) => i.action === choice);
  };
  await app.pick("manage");
  assert.deepEqual(events, ["start1", "start2", "stop1"]);
  assert.equal(app.env().ANTHROPIC_BASE_URL, "http://127.0.0.1:4002");
  assert.match(app.status.tooltip, /Running/);
});
