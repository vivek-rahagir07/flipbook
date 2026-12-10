import crypto from 'node:crypto';

let cachedToken = null;
let cachedTokenExpiry = 0;

export function hasGoogleDriveConfig() {
  const hasOAuth = Boolean(
    process.env.GOOGLE_CLIENT_ID &&
      process.env.GOOGLE_CLIENT_SECRET &&
      process.env.GOOGLE_REFRESH_TOKEN
  );
  const hasServiceAccount = Boolean(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
  return hasOAuth || hasServiceAccount;
}

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function getAccessToken() {
  if (cachedToken && Date.now() < cachedTokenExpiry - 30_000) {
    return cachedToken;
  }

  // Method 1: OAuth2 Refresh Token (works with personal @gmail.com Google Drive)
  if (
    process.env.GOOGLE_CLIENT_ID &&
    process.env.GOOGLE_CLIENT_SECRET &&
    process.env.GOOGLE_REFRESH_TOKEN
  ) {
    const body = new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      refresh_token: process.env.GOOGLE_REFRESH_TOKEN,
      grant_type: 'refresh_token',
    });

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    const data = await res.json();
    if (!res.ok || !data.access_token) {
      throw new Error(data.error_description || data.error || 'Google OAuth token refresh failed.');
    }
    cachedToken = data.access_token;
    cachedTokenExpiry = Date.now() + (data.expires_in || 3600) * 1000;
    return cachedToken;
  }

  // Method 2: Service Account JSON (works with Google Workspace / Shared Drives)
  if (process.env.GOOGLE_SERVICE_ACCOUNT_JSON) {
    const sa = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
    const now = Math.floor(Date.now() / 1000);
    const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claimSet = base64UrlEncode(
      JSON.stringify({
        iss: sa.client_email,
        scope: 'https://www.googleapis.com/auth/drive.file',
        aud: 'https://oauth2.googleapis.com/token',
        exp: now + 3600,
        iat: now,
      })
    );
    const unsigned = `${header}.${claimSet}`;
    const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), sa.private_key);
    const assertion = `${unsigned}.${base64UrlEncode(signature)}`;

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.access_token) {
      throw new Error(data.error_description || data.error || 'Google Service Account auth failed.');
    }
    cachedToken = data.access_token;
    cachedTokenExpiry = Date.now() + (data.expires_in || 3600) * 1000;
    return cachedToken;
  }

  throw new Error('Google Drive credentials are not configured.');
}

export async function uploadPdfToGoogleDrive(pdfBuffer, filename, metadata = {}) {
  const token = await getAccessToken();

  const fileMetadata = {
    name: filename.endsWith('.pdf') ? filename : `${filename}.pdf`,
    mimeType: 'application/pdf',
    description: JSON.stringify({
      title: metadata.title || '',
      author: metadata.author || '',
      theme: metadata.theme || 'parchment',
      hardCover: metadata.hardCover !== false,
    }),
  };

  if (process.env.GOOGLE_DRIVE_FOLDER_ID) {
    fileMetadata.parents = [process.env.GOOGLE_DRIVE_FOLDER_ID];
  }

  const boundary = `folio_${crypto.randomBytes(12).toString('hex')}`;
  const part1 = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(fileMetadata)}\r\n--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`,
    'utf8'
  );
  const part2 = Buffer.from(`\r\n--${boundary}--`, 'utf8');
  const multipartBody = Buffer.concat([part1, pdfBuffer, part2]);

  const uploadRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,webViewLink,webContentLink&supportsAllDrives=true',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
        'Content-Length': String(multipartBody.length),
      },
      body: multipartBody,
    }
  );

  const uploaded = await uploadRes.json();
  if (!uploadRes.ok || !uploaded.id) {
    throw new Error(uploaded.error?.message || 'Failed to upload PDF to Google Drive.');
  }

  // Make the file readable by anyone with the link so the flipbook link works publicly
  const permRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(uploaded.id)}/permissions?supportsAllDrives=true`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        role: 'reader',
        type: 'anyone',
      }),
    }
  );

  if (!permRes.ok) {
    const permErr = await permRes.json().catch(() => ({}));
    throw new Error(permErr.error?.message || 'Uploaded PDF, but failed to make Google Drive link public.');
  }

  return {
    fileId: uploaded.id,
    webViewLink: `https://drive.google.com/file/d/${uploaded.id}/view`,
    directDownloadUrl: `https://drive.usercontent.google.com/download?id=${uploaded.id}&export=download&confirm=t`,
  };
}

export async function fetchGoogleDriveFileMeta(fileId) {
  // Prefer authenticated metadata lookup when credentials exist; otherwise return basic metadata
  if (hasGoogleDriveConfig()) {
    try {
      const token = await getAccessToken();
      const res = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,size,description,createdTime&supportsAllDrives=true`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (res.ok) {
        const f = await res.json();
        let parsedDesc = {};
        try {
          if (f.description) parsedDesc = JSON.parse(f.description);
        } catch {
          parsedDesc = {};
        }
        return {
          id: `gd-${fileId}`,
          driveFileId: fileId,
          title: parsedDesc.title || (f.name || 'Google Drive Book').replace(/\.pdf$/i, ''),
          author: parsedDesc.author || '',
          originalFilename: f.name || `${fileId}.pdf`,
          fileSize: Number(f.size) || 0,
          pageCount: null,
          theme: parsedDesc.theme || 'parchment',
          hardCover: parsedDesc.hardCover !== false,
          soundEnabled: true,
          pdfUrl: `https://drive.google.com/file/d/${fileId}/view`,
          createdAt: f.createdTime || new Date().toISOString(),
          views: 0,
          storageProvider: 'gdrive',
        };
      }
    } catch {
      // Fall through to stateless metadata
    }
  }

  return {
    id: `gd-${fileId}`,
    driveFileId: fileId,
    title: 'Shared Google Drive Book',
    author: '',
    originalFilename: `${fileId}.pdf`,
    fileSize: 0,
    pageCount: null,
    theme: 'parchment',
    hardCover: true,
    soundEnabled: true,
    pdfUrl: `https://drive.google.com/file/d/${fileId}/view`,
    createdAt: new Date().toISOString(),
    views: 0,
    storageProvider: 'gdrive',
  };
}
