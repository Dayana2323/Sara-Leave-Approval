// Looks up the sender's work email from Microsoft 365, using the identity Teams attaches to every message.
// The user can never "claim" to be someone else: we only trust Teams' aadObjectId.

let cached = { token: null, expires: 0 };

async function getGraphToken() {
  if (cached.token && Date.now() < cached.expires - 60_000) return cached.token;
  const res = await fetch(
    `https://login.microsoftonline.com/${process.env.tenantId}/oauth2/v2.0/token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.clientId,
        client_secret: process.env.clientSecret,
        grant_type: 'client_credentials',
        scope: 'https://graph.microsoft.com/.default',
      }),
    }
  );
  const data = await res.json();
  if (!res.ok) throw new Error(`Microsoft sign-in failed: ${data.error_description || res.status}`);
  cached = { token: data.access_token, expires: Date.now() + data.expires_in * 1000 };
  return cached.token;
}

export async function getUserEmail(aadObjectId) {
  if (!aadObjectId) throw new Error('Teams did not send a user identity with this message.');
  const token = await getGraphToken();
  const res = await fetch(
    `https://graph.microsoft.com/v1.0/users/${aadObjectId}?$select=displayName,mail,userPrincipalName`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const data = await res.json();
  if (!res.ok) throw new Error(`Could not read your Microsoft profile: ${data.error?.message || res.status}`);
  return {
    name: data.displayName,
    email: (data.mail || data.userPrincipalName || '').toLowerCase(),
  };
}
