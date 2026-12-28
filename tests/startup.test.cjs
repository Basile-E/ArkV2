const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");
const { createDesktopConfig } = require("../scripts/package-mac-app.cjs");
const { registerStartupSmokeTest } = require("../electron/modules/app/startup-smoke");
const { registerTrustedWebContents } = require("../electron/modules/core/security");
const read = p => fs.readFileSync(path.join(__dirname, "..", p), "utf8");

function bootDocument() {
  return new JSDOM(read("src/index.html"), {
    url: "http://127.0.0.1:5173",
    runScripts: "dangerously",
  });
}

test("plain browser shows a clear desktop-only message rather than a permanent logo", () => {
  const dom = bootDocument();
  try {
    vm.runInContext(read("src/main.jsx"), dom.getInternalVMContext());
    const loader = dom.window.document.getElementById("initial-loader");
    assert.equal(loader.dataset.failed, "true");
    assert.match(loader.textContent, /Open ArkV2 on your Mac/);
    assert.match(loader.textContent, /yarn start/);
  } finally {
    dom.window.close();
  }
});

test("the ArkV2 boot logo cannot be replaced by an old cached Ascendara logo", () => {
  const dom = new JSDOM(read("src/index.html"), {
    url: "http://127.0.0.1:5173",
    runScripts: "dangerously",
    beforeParse(window) {
      window.localStorage.setItem("ascendara-logo", "https://example.invalid/old.png");
      window.localStorage.setItem("ascendara-theme", "dark");
    },
  });
  try {
    const loader = dom.window.document.getElementById("initial-loader");
    assert.equal(new URL(loader.querySelector("img").src).pathname, "/icon.png");
    assert.equal(new URL(loader.querySelector("img").src).search, "?brand=ark-v1");
    assert.equal(dom.window.localStorage.getItem("ascendara-logo"), null);
    assert.equal(dom.window.localStorage.getItem("ascendara-theme"), "dark");
    assert.equal(dom.window.document.documentElement.dataset.theme, "dark");
    assert.equal(
      new URL(dom.window.document.querySelector('link[rel="icon"]').href).pathname,
      "/icon.png"
    );
    assert.doesNotMatch(read("src/hooks/useAppIcon.js"), /fetch\(/);
  } finally {
    dom.window.close();
  }
});

test("desktop branding uses the same local resource for renderer, replay and native windows", () => {
  const png = fs.readFileSync(path.join(__dirname, "../src/public/icon.png"));
  const replay = fs.readFileSync(path.join(__dirname, "../electron/replay/logo.png"));
  assert.deepEqual(png, replay);
  assert.equal(png.readUInt32BE(16), 512);
  assert.equal(png.readUInt32BE(20), 512);
  const icns = fs.readFileSync(path.join(__dirname, "../branding/ark-icon.icns"));
  assert.equal(icns.toString("ascii", 0, 4), "icns");
  const config = createDesktopConfig(JSON.parse(read("package.json")).build);
  assert.equal(config.mac.icon, "branding/ark-icon.icns");
  assert.ok(
    config.mac.extraResources.some(
      resource => resource.from === "src/public/icon.png" && resource.to === "icon.png"
    )
  );
  const { getAppIconPath } = require("../electron/modules/core/brand");
  assert.equal(
    getAppIconPath({ platform: "darwin", packaged: false }),
    path.join(__dirname, "../src/public/icon.png")
  );
  assert.equal(
    getAppIconPath({
      platform: "darwin",
      packaged: true,
      resourcesPath: "/bundle/Resources",
    }),
    path.join("/bundle/Resources", "icon.png")
  );
  assert.equal(
    getAppIconPath({ platform: "win32", packaged: false }),
    path.join(__dirname, "../branding/ark-icon.ico")
  );
});

test("startup reporter reveals a text-only error even after the initial splash was hidden", () => {
  const dom = bootDocument();
  try {
    const loader = dom.window.document.getElementById("initial-loader");
    loader.style.display = "none";
    dom.window.__ARKV2_BOOT__.fail("<img src=x onerror=alert(1)> unavailable");
    assert.equal(loader.style.display, "flex");
    assert.equal(loader.querySelector("img").hidden, true);
    assert.equal(loader.querySelector(".startup-error").hidden, false);
    assert.equal(loader.querySelector("#startup-error-message").children.length, 0);
    assert.match(
      loader.querySelector("#startup-error-message").textContent,
      /unavailable/
    );
  } finally {
    dom.window.close();
  }
});

test("successful startup removes the HTML loader and late optional asset failures cannot restore it", () => {
  const dom = bootDocument();
  try {
    dom.window.__ARKV2_BOOT__.complete();
    dom.window.__ARKV2_BOOT__.fail("optional asset failed");
    assert.equal(
      dom.window.document.getElementById("initial-loader").style.display,
      "none"
    );
  } finally {
    dom.window.close();
  }
});

test("macOS preview has separate name, output and no mandatory native helpers", () => {
  const original = JSON.parse(read("package.json")).build;
  const config = createDesktopConfig(original);
  assert.equal(config.productName, "ArkV2");
  assert.equal(config.appId, "com.arkv2.desktop");
  assert.equal(config.directories.output, "dist/desktop");
  assert.equal(config.extraMetadata.main, "electron/app.js");
  assert.equal(config.extraMetadata.arkv2NativeHelpers, false);
  assert.ok(config.files.includes("build/**/*"));
  assert.ok(
    config.mac.extraResources.every(resource => !resource.from.includes("binaries/"))
  );
  assert.equal(config.mac.notarize, false);
  assert.equal(original.productName, "Ascendara");
});

test("normal renderer ready message cannot quit the app; untrusted smoke message is ignored", async () => {
  let listener,
    exits = 0;
  const app = {
    exit: () => {
      exits++;
    },
  };
  registerStartupSmokeTest({
    app,
    ipcMain: {
      on: (_name, cb) => {
        listener = cb;
      },
    },
    argv: [],
  });
  const frame = { origin: "http://127.0.0.1:5173", url: "http://127.0.0.1:5173/" };
  const sender = { mainFrame: frame };
  registerTrustedWebContents(sender, frame.origin);
  await listener({ sender, senderFrame: frame });
  assert.equal(exits, 0);
  registerStartupSmokeTest({
    app,
    ipcMain: {
      on: (_name, cb) => {
        listener = cb;
      },
    },
    argv: ["--arkv2-smoke-test"],
    timeoutMs: 20,
  });
  await listener({ sender, senderFrame: { ...frame } });
  assert.equal(exits, 0);
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(exits, 1);
});

test(
  "Mac main process registers real IPC handlers and reveals a window without a backend (mock Electron)",
  { skip: process.platform === "win32" },
  () => {
    const os = require("node:os");
    const { spawnSync } = require("node:child_process");
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "arkv2-mock-startup-"));
    try {
      const result = spawnSync(
        process.execPath,
        [path.join(__dirname, "fixtures/mock-mac-startup.cjs")],
        {
          cwd: path.join(__dirname, ".."),
          env: { ...process.env, HOME: home, ARKV2_SERVER_URL: "http://127.0.0.1:8787" },
          encoding: "utf8",
          timeout: 15000,
        }
      );
      assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
      assert.match(result.stdout, /MOCK MAC STARTUP PASS/);
      assert.doesNotMatch(result.stdout + result.stderr, /Unhandled Rejection/);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  }
);

test("Services is the canonical ArkV2 route and old navigation order is preserved", async () => {
  const { normalizeNavigationOrder } = await import("../src/lib/navigationOrder.js");
  const order = normalizeNavigationOrder(["/ascend", "/downloads", "/services", "/library"]);
  assert.deepEqual(order.slice(0, 3), ["/services", "/downloads", "/library"]);
  assert.equal(order.filter(path => path === "/services").length, 1);
  assert.ok(!order.includes("/ascend"));
  assert.match(read("src/app.jsx"), /path="services" element=\{<ArkServices \/>\}/);
  assert.match(read("src/app.jsx"), /path="ascend" element=\{<Navigate to="\/services" replace \/>\}/);
});

test("service catalogue declares unimplemented services explicitly, not fake memberships", async () => {
  const { ARK_SERVICES, servicePath } = await import("../src/lib/arkServices.js");
  const states = Object.fromEntries(ARK_SERVICES.map(service => [service.id, service.state]));
  assert.equal(states.organization, "available");
  for (const id of ["cloudSaves", "achievements", "librarySync", "remoteDownloads", "social", "reviews", "mods", "trainers"]) {
    assert.equal(states[id], "planned");
    assert.equal(servicePath(id), "/services?service=" + id);
  }
  assert.equal(states.serverCatalog, "available");
  assert.equal(Object.values(states).filter(state => state === "available").length, 2);
});

test("local queues and Retro do not depend on upstream subscriptions; cloud stays disconnected", () => {
  for (const file of ["src/pages/Download.jsx", "src/pages/Downloads.jsx", "src/pages/big-picture/useBigPicturePage.js"]) {
    assert.doesNotMatch(read(file), /download\.toast\.downloadQueueLimit|downloads\.ascendRequired/);
  }
  assert.doesNotMatch(read("src/components/download/DownloadDialogs.jsx"), /isAuthenticated/);
  assert.doesNotMatch(read("src/pages/big-picture/QueuePromptDialog.jsx"), /isAuthenticated/);
  const localRetro = read("src/services/library/retroService.js").split("export async function retroCall")[1].split("export async function uploadRetroBackup")[0];
  assert.doesNotMatch(localRetro, /auth|verifyAscendAccess|Subscription/);
  assert.match(read("src/components/RetroCloudSaves.jsx"), /ArkServicePlaceholder service="cloudSaves"/);
});
