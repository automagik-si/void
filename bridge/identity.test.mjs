// bun bridge/identity.test.mjs — isolated OIDC issuer, no external calls or credentials.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "void-identity-"));
const issuer = "https://identity.invalid";
const originalFetch = globalThis.fetch;
const {privateKey,publicKey} = crypto.generateKeyPairSync("ed25519");
const encode = data => Buffer.from(JSON.stringify(data)).toString("base64url");
const env = {
  VOID_STATE_DIR:root, VOID_BEINGS_DIR:path.join(root,"beings"), VOID_OWNER_ID:"owner",
  AUTOMAGIK_ID_ISSUER:issuer, AUTOMAGIK_ID_CLIENT_ID:"void", ARCA_VOID_DISABLE_WATCH:"1",
};
const before = {...process.env};
Object.assign(process.env,env);

try {
  const auth = await import("./auth.mjs");
  const backend = await import("./matrix-backend.mjs");
  const picture = "https://profile.invalid/portrait";
  const subject = "test-subject";
  let claims, profile;
  globalThis.fetch = async (url, options) => {
    assert.equal(new URL(url).origin, issuer);
    switch (new URL(url).pathname) {
      case "/.well-known/openid-configuration":
        return Response.json({issuer, authorization_endpoint:issuer+"/authorize", token_endpoint:issuer+"/token",
          jwks_uri:issuer+"/keys", userinfo_endpoint:issuer+"/profile"});
      case "/keys": return Response.json({keys:[publicKey.export({format:"jwk"})]});
      case "/token": {
        const data = encode({alg:"EdDSA"})+"."+encode(claims);
        const signature = crypto.sign(null,Buffer.from(data),privateKey).toString("base64url");
        return Response.json({id_token:data+"."+signature, access_token:"test-only"});
      }
      case "/profile":
        assert.equal(options.headers.Authorization,"Bearer test-only");
        return Response.json(profile);
      default: throw new Error("Unexpected provider request");
    }
  };

  async function login(token = {}, info = {}, opts = {}, mayClaim = true) {
    const {state,authUrl} = await auth.startOidcLogin(opts);
    const params = new URL(authUrl).searchParams;
    assert.equal(params.get("code_challenge_method"),"S256");
    assert.equal(params.get("scope"),"openid profile");
    assert.equal(params.has("dm"),false);
    assert.equal(new URL(params.get("redirect_uri")).search,"");
    const iat = Math.floor(Date.now()/1000);
    claims = {iss:issuer, aud:"void", sub:subject, iat, exp:iat+120, nonce:params.get("nonce"), ...token};
    profile = {sub:claims.sub, name:"Test Operator", picture, email:"test@example.invalid", ...info};
    return auth.finishOidcCallback({code:"test", state, mayClaim});
  }
  for (const invalid of [{iss:"other"}, {aud:"other"}, {azp:"other"}, {sub:""}, {nonce:"other"}, {exp:0}]) {
    await assert.rejects(login(invalid));
  }
  await assert.rejects(login({}, {sub:"other"}), /profile mismatch/);
  await assert.rejects(login({}, {}, {}, false), /owner unavailable/); // only where outside.mjs says so
  assert.equal(auth.getOwner(),null);
  assert.deepEqual(backend.listActors(),[]);
  const first = await login({}, {}, {returnTo:"https://other.invalid"});
  assert.equal(first.destination,"/matrix");
  const cookie = "void_session="+first.sid;
  assert.equal(auth.getHumanByCookie("other_"+cookie), null);
  const viewer = backend.matrixViewer(auth.getHumanByCookie("a=1; "+cookie));
  assert.equal(viewer.id,"owner");
  assert.equal(viewer.picture,picture);
  assert.equal(viewer.email,profile.email);
  assert.equal(viewer.name,profile.name);
  const actors = backend.listActors();
  assert.equal(actors.length,1);
  assert.equal(actors[0].paired,true);
  assert.doesNotMatch(JSON.stringify(actors), /test-subject|profile.invalid|test@example/);
  await assert.rejects(login({sub:"another"}), /Invitation required/);
  const invite = auth.createInvite({single_use:true});
  const guest = await login({sub:"another"}, {picture:"file:///invalid"}, {inviteToken:invite.token,returnTo:"/messenger"});
  assert.equal(guest.destination,"/messenger");
  assert.equal(guest.person.picture,"");
  assert.notEqual(guest.person.id,viewer.id);
  await assert.rejects(login({sub:"third"}, {}, {inviteToken:invite.token}));
  auth.endHumanSession("void_session="+guest.sid);
  assert.ok(auth.endHumanSession(cookie));
  assert.equal(auth.getHumanByCookie(cookie),null);
  assert.deepEqual(backend.listActors(),[]);
  for (const [returnTo,dm,destination] of [
    ["/matrix","design-studio","/matrix?dm=design-studio"],
    ["/matrix","//other.invalid","/matrix"],
    ["/matrix","studio&return_to=window","/matrix"],
    ["/matrix","x".repeat(97),"/matrix"],
    ["https://other.invalid","studio","/matrix"],
    ["/xr","studio","/matrix"],
    ["/window","studio","/auth/window"],
    ["/messenger","studio","/messenger"],
  ]) {
    const flow = await login({}, {}, {returnTo,dm});
    assert.equal(flow.destination,destination);
    auth.endHumanSession("void_session="+flow.sid);
  }
  // A link leads through the sign-in to its place, and to nothing else.
  for (const [returnTo,at,destination] of [
    ["/matrix","card-4k2m9x1q","/matrix?at=card-4k2m9x1q"],
    ["/matrix","question","/matrix?at=question"],
    ["/matrix","terminal-4k2m9x1q","/matrix?at=terminal-4k2m9x1q"],
    ["/matrix","https://other.invalid","/matrix"],
    ["/matrix","//other.invalid","/matrix"],
    ["/matrix","question&return_to=window","/matrix"],
    ["/matrix","card-4k2m9x1q\r\nSet-Cookie: a=b","/matrix"],
    ["/matrix","settings","/matrix"],
    ["/matrix",["question"],"/matrix"],
    ["/window","question","/auth/window"],
    ["https://other.invalid","question","/matrix"],
  ]) {
    const flow = await login({}, {}, {returnTo,at});
    assert.equal(flow.destination,destination);
    auth.endHumanSession("void_session="+flow.sid);
  }
  assert.equal((await login()).person.id, viewer.id);
  console.log("Automagik ID claim, session, invitation and profile checks passed");
} finally {
  globalThis.fetch = originalFetch;
  for (const key in env) {
    if (before[key] === undefined) delete process.env[key];
    else process.env[key] = before[key];
  }
  fs.rmSync(root,{recursive:true,force:true});
}
