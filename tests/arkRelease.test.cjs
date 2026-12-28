"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { collectAssets, writeChecksums, releaseNotes, publishRelease } = require("../scripts/publish-arkv2-release.cjs");
const { resolveVersion } = require("../scripts/arkv2-version.cjs");
const sha = "0123456789abcdef0123456789abcdef01234567";
const tag = resolveVersion({ env: { GITHUB_SHA: sha } }).tag;
const previous = "v0.1.0-abcdef01";
const repo = "Basile-E/ArkV2";
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ark-release-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root,"macos")); fs.mkdirSync(path.join(root,"windows"));
  const mac = path.join(root,"macos","ArkV2-macOS-"+tag+"-arm64.zip");
  const win = path.join(root,"windows","ArkV2-Server-"+tag+"-Windows-x64.exe");
  fs.writeFileSync(mac,Buffer.concat([Buffer.from([0x50,0x4b,0x03,0x04]),Buffer.from("synthetic archive fixture")]));
  fs.writeFileSync(win,"MZ synthetic executable fixture");
  return {root,mac,win};
}
function fakeGit({tagSha=null,hasPrevious=true}={}) {
  const calls=[];
  const git=args=>{
    calls.push(args);
    if(args[0]==="rev-parse"&&args[1]==="HEAD")return sha;
    if(args[0]==="rev-parse"){if(!tagSha)throw Error("unknown tag");return tagSha;}
    if(args[0]==="show"){assert.equal(args[1],sha+":server/version.json");return JSON.stringify(require("../server/version.json"));}
    if(args[0]==="describe"){if(!hasPrevious)throw Error("no previous release");return previous;}
    if(args[0]==="log")return "- Add LAN connection (01234567)";
    throw Error("Unexpected git call: "+args.join(" "));
  };
  return {git,calls};
}
function fakeGh({release=null,interrupt=false,remoteSha=sha}={}) {
  const calls=[];
  let state=release, ref=release&&!release.isDraft?remoteSha:null;
  const gh=args=>{
    calls.push(args);
    if(args[0]==="api"){
      if(args[1].includes("/git/ref/tags/")){
        if(!ref)throw Error("HTTP 404: Not Found");
        return JSON.stringify({object:{type:"commit",sha:ref}});
      }
      if(args[1]==="--method"&&args[2]==="POST"){
        assert.equal(args[3],"repos/"+repo+"/git/refs");
        assert.ok(args.includes("ref=refs/tags/"+tag)); assert.ok(args.includes("sha="+sha));
        ref=remoteSha; return "{}";
      }
      throw Error("Unexpected API call: "+args.join(" "));
    }
    const [command,subcommand,target]=args;
    assert.equal(command,"release"); assert.equal(target,tag);
    assert.deepEqual(args.slice(-2),["--repo",repo]);
    if(subcommand==="view"){
      if(!state)throw Error("release not found");
      return JSON.stringify(state);
    }else if(subcommand==="create"){
      assert.equal(state,null); assert.ok(args.includes("--draft"));assert.ok(args.includes("--verify-tag"));assert.equal(ref,sha);
      // GitHub may report the branch name even when tag was created explicitly.
      state={tagName:tag,targetCommitish:"main",isDraft:true,isPrerelease:false,assets:[]};
    }else if(subcommand==="upload"){
      if(interrupt)throw Error("Upload interrupted.");
      const file=args[3],name=path.basename(file),existing=state.assets.find(a=>a.name===name);
      if(existing){assert.ok(args.includes("--clobber"));assert.notEqual(existing.state,"uploaded");state.assets=state.assets.filter(a=>a!==existing);}
      state.assets.push({name,size:fs.statSync(file).size,state:"uploaded",digest:"sha256:"+crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")});
    }else if(subcommand==="edit"){
      assert.ok(args.includes("--draft=false"));assert.ok(args.includes("--verify-tag"));assert.equal(ref,sha);
      state.isDraft=false; state.isPrerelease=args.includes("--prerelease");
      assert.ok(args.includes(state.isPrerelease?"--latest=false":"--latest"));
    }else throw Error("Unexpected gh call: "+args.join(" "));
    return "";
  };
  return {gh,calls,state:()=>state};
}
test("exact versioned platform files and individual SHA-256 files",async t=>{
  const f=fixture(t),assets=collectAssets(f.root,tag);
  assert.deepEqual(assets.map(a=>a.file),[f.mac,f.win]);
  const sums=await writeChecksums(f.root,assets);
  for(const [i,asset] of assets.entries())assert.equal(fs.readFileSync(sums[i].file,"utf8"),crypto.createHash("sha256").update(fs.readFileSync(asset.file)).digest("hex")+"  "+asset.name+"\n");
  fs.unlinkSync(f.mac);
  assert.equal(collectAssets(f.root,tag,["windows"]).length,1);
  assert.throws(()=>collectAssets(f.root,tag),/exactly one/);
  fs.writeFileSync(f.win,"not an exe");assert.throws(()=>collectAssets(f.root,tag,["windows"]),/header/);
  assert.throws(()=>collectAssets(f.root,"v0.1.0-dirty"),/Invalid ArkV2/);
});
test("notes show missing platform and correct test status",t=>{
  const f=fixture(t),g=fakeGit(),assets=collectAssets(f.root,tag,["windows"]);
  const notes=releaseNotes({tag,sha,assets,git:g.git,runUrl:"https://github.com/"+repo+"/actions/runs/123"});
  assert.match(notes,/Pas encore disponible/);assert.match(notes,/sans test de démarrage/);
  assert.match(notes,/Modifications depuis v0.1.0-abcdef01/);assert.match(notes,/actions\/runs\/123/);
  assert.match(releaseNotes({tag,sha,assets,git:g.git,tested:true}),/réussi les tests/);
});
test("Windows publishes immediately, then Mac completes same release without reuploading Windows",async t=>{
  const f=fixture(t),g=fakeGit(),h=fakeGh(),args={root:f.root,sha,repo,git:g.git,gh:h.gh};
  const first=await publishRelease({...args,platforms:["windows"]});
  assert.equal(first.complete,false);assert.equal(h.state().isDraft,false);assert.equal(h.state().isPrerelease,true);
  assert.equal(h.state().assets.length,2);
  const windows=h.state().assets[0]; const count=h.calls.length;
  const second=await publishRelease({...args,platforms:["macos"]});
  assert.equal(second.complete,true);assert.equal(h.state().isPrerelease,false);
  assert.equal(h.state().assets.length,4);assert.equal(h.state().assets[0],windows);
  assert.equal(h.calls.slice(count).filter(c=>c[1]==="upload").length,2);
  const retry=await publishRelease({...args,platforms:["windows"]});
  assert.equal(retry.alreadyPublished,true);assert.equal(h.state().assets.length,4);
});
test("complete historical pair is published once",async t=>{
  const f=fixture(t),h=fakeGh(),g=fakeGit();
  const result=await publishRelease({root:f.root,sha,repo,git:g.git,gh:h.gh,tested:true});
  assert.equal(result.complete,true);assert.equal(h.state().isPrerelease,false);assert.equal(h.state().assets.length,4);
});
test("interrupted upload stays a draft",async t=>{
  const f=fixture(t),h=fakeGh({interrupt:true});
  await assert.rejects(()=>publishRelease({root:f.root,sha,repo,git:fakeGit().git,gh:h.gh,platforms:["windows"]}),/interrupted/);
  assert.equal(h.state().isDraft,true);assert.ok(!h.calls.some(c=>c[1]==="edit"));
});
test("wrong tag, asset conflict and uploaded-file mismatch stop without replacement",async t=>{
  const f=fixture(t),h=fakeGh();
  await assert.rejects(()=>publishRelease({root:f.root,sha,repo,git:fakeGit({tagSha:"a".repeat(40)}).git,gh:h.gh}),/different commit/);
  assert.equal(h.calls.length,0);
  const conflict=fakeGh({release:{tagName:tag,targetCommitish:sha,isDraft:true,isPrerelease:false,assets:[{name:"unrelated.exe"}]}});
  await assert.rejects(()=>publishRelease({root:f.root,sha,repo,git:fakeGit().git,gh:conflict.gh}),/Unexpected/);
  const args={root:f.root,sha,repo,git:fakeGit().git,gh:h.gh,platforms:["windows"]};
  await publishRelease(args);
  fs.appendFileSync(f.win,"changed");
  await assert.rejects(()=>publishRelease(args),/does not match/);
  assert.equal(h.state().assets.length,2);
});

test("an existing draft reporting main is resumed with the exact source tag",async t=>{
  const f=fixture(t),h=fakeGh({release:{tagName:tag,targetCommitish:"main",isDraft:true,isPrerelease:false,assets:[]}});
  const result=await publishRelease({root:f.root,sha,repo,git:fakeGit().git,gh:h.gh,platforms:["windows"]});
  assert.equal(result.complete,false);assert.equal(h.state().isDraft,false);
  assert.ok(h.calls.some(c=>c[0]==="api"&&c.includes("POST")));
  assert.ok(!h.calls.some(c=>c[0]==="release"&&c[1]==="create"));
});
