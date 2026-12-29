"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite");
const {createIgdb}=require("../server/igdb.cjs");
test("IGDB uses server-side OAuth, never returns secrets, and searches the fixed endpoint",async()=>{
  const db=new DatabaseSync(":memory:");let authenticated=0,searches=0;
  const signal=new AbortController().signal;
  const igdb=createIgdb({db,signal,fetchImpl:async(url,options)=>{
    if(url==="https://id.twitch.tv/oauth2/token"){
      authenticated++;assert.equal(options.body.get("grant_type"),"client_credentials");
      assert.equal(options.body.get("client_secret"),"testsecret123");
      return Response.json({access_token:"test-access-token",expires_in:3600});
    }
    assert.equal(url,"https://api.igdb.com/v4/games");searches++;
    assert.equal(options.headers.Authorization,"Bearer test-access-token");
    assert.match(options.body,/search "Example";/);
    return Response.json([{id:1,name:"Example"}]);
  }});
  assert.deepEqual(igdb.status(),{configured:false});
  assert.deepEqual(await igdb.save("testclientid","testsecret123"),{configured:true});
  assert.deepEqual(await igdb.search("Example"),{games:[{id:1,name:"Example"}]});
  assert.equal(authenticated,1);assert.equal(searches,1);
  assert.deepEqual(igdb.clear(),{configured:false});db.close();
});
test("IGDB direct ID lookup and rate limit retry-after are enforced",async()=>{
  const db=new DatabaseSync(":memory:");const signal=new AbortController().signal;
  const times=[];
  const igdb=createIgdb({db,signal,fetchImpl:async(url,options)=>{
    if(url.includes("oauth2"))return Response.json({access_token:"test-token",expires_in:3600});
    times.push(Date.now());assert.match(options.body,/where id = 42;/);
    if(times.length===2)return new Response("",{status:429,headers:{"Retry-After":"2"}});
    return Response.json([{id:42,name:"Exact"}]);
  }});
  await igdb.save("testclientid","testsecret123");
  await igdb.lookup({igdbId:42},"Exact");
  await assert.rejects(igdb.lookup({igdbId:42},"Exact"),e=>e.retryAfterMs===2000);
  assert.ok(times[1]-times[0]>=340);db.close();
});
