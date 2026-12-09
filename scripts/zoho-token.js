// One-time helper: swap the Zoho Self Client "Generate Code" value for a refresh token.
// Usage: node --env-file=.env scripts/zoho-token.js PASTE_CODE_HERE
// Needs ZOHO_DC, ZOHO_CLIENT_ID and ZOHO_CLIENT_SECRET already filled in .env.
// Run it within 10 minutes of generating the code. Then copy the refresh token into .env.

const code = process.argv[2];
if (!code) {
  console.log('Usage: node --env-file=.env scripts/zoho-token.js PASTE_CODE_HERE');
  process.exit(1);
}
const dc = process.env.ZOHO_DC || 'zoho.in';
const missing = ['ZOHO_CLIENT_ID', 'ZOHO_CLIENT_SECRET'].filter((k) => !process.env[k]?.trim());
if (missing.length) {
  console.log(`❌ ${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} empty in .env. Fill them in from the Client Secret tab, save the file, then run this again with a fresh code.`);
  process.exit(1);
}
const res = await fetch(`https://accounts.${dc}/oauth/v2/token`, {
  method: 'POST',
  body: new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: process.env.ZOHO_CLIENT_ID,
    client_secret: process.env.ZOHO_CLIENT_SECRET,
    code,
  }),
});
const data = await res.json();
if (!data.refresh_token) {
  console.log('❌ Zoho did not return a refresh token:', data.error || JSON.stringify(data));
  console.log('   Common causes: code older than 10 minutes, wrong data centre (ZOHO_DC), or wrong client id/secret.');
  process.exit(1);
}
console.log('✅ Refresh token (put this in .env as ZOHO_REFRESH_TOKEN, never in chat):');
console.log(data.refresh_token);
