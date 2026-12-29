"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
test("client explains each reference failure without exposing server metadata",async()=>{
  const {describeResolution}=await import("../src/lib/arkDownloadDiagnostics.js");
  const text=describeResolution({reason:"unsupported",linked:true,diagnostics:[{code:"approval_required",count:2},{code:"unsupported_protocol",count:1}]});
  assert.match(text,/2 références/);
  assert.match(text,/SHA-256/);
  assert.match(text,/HTTPS directe/);
  assert.match(describeResolution({reason:"unsupported",details:["invalid_hash"]}),/invalide/);
  assert.match(describeResolution({reason:"identity_conflict"}),/identifiants/);
  assert(!describeResolution({reason:"unsupported",details:["https://private.invalid"]}).includes("private.invalid"));
});
