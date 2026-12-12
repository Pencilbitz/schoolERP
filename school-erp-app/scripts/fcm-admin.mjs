// Firebase Management + FCM helper, signing with the repo's service account
// (the same credential src/lib/messaging/fcm.ts sends with).
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';

const envPath = process.env.ENV_PATH;
const line = readFileSync(envPath, 'utf8').split('\n').find((l) => l.startsWith('FIREBASE_SERVICE_ACCOUNT='));
const sa = JSON.parse(line.slice('FIREBASE_SERVICE_ACCOUNT='.length));

async function accessToken(scope) {
  const now = Math.floor(Date.now() / 1000);
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({
    iss: sa.client_email,
    scope,
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })}`;
  const signer = createSign('RSA-SHA256');
  signer.update(unsigned);
  const jwt = `${unsigned}.${signer.sign(sa.private_key, 'base64url')}`;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${jwt}`,
  });
  const json = await res.json();
  if (!json.access_token) throw new Error('token: ' + JSON.stringify(json));
  return json.access_token;
}

const api = 'https://firebase.googleapis.com/v1beta1';
const project = `projects/${sa.project_id}`;

async function call(token, method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

const cmd = process.argv[2];

if (cmd === 'register') {
  const token = await accessToken('https://www.googleapis.com/auth/cloud-platform');
  // already there?
  const list = await call(token, 'GET', `${api}/${project}/androidApps`);
  const pkg = 'com.eduorbiq.schoolradar_mobile';
  let app = (list.json?.apps ?? []).find((a) => a.packageName === pkg);
  if (!app) {
    const op = await call(token, 'POST', `${api}/${project}/androidApps`, {
      packageName: pkg,
      displayName: 'SchoolRadar Mobile (Android)',
    });
    console.error('create:', op.status, JSON.stringify(op.json).slice(0, 200));
    // poll the operation
    for (let i = 0; i < 20 && !app; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const again = await call(token, 'GET', `${api}/${project}/androidApps`);
      app = (again.json?.apps ?? []).find((a) => a.packageName === pkg);
    }
  }
  if (!app) throw new Error('android app never appeared');
  console.error('app:', app.appId);
  const cfg = await call(token, 'GET', `${api}/${app.name}/config`);
  process.stdout.write(Buffer.from(cfg.json.configFileContents, 'base64').toString('utf8'));
} else if (cmd === 'send') {
  const [, , , deviceToken, title, body] = process.argv;
  const token = await accessToken('https://www.googleapis.com/auth/firebase.messaging');
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      message: {
        token: deviceToken,
        notification: { title, body },
        android: { priority: 'HIGH', notification: { channel_id: 'schoolradar_events' } },
      },
    }),
  });
  console.log(res.status, await res.text());
} else {
  throw new Error('usage: fcm-admin.mjs register | send <token> <title> <body>');
}
