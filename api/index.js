import { google } from 'googleapis';

// Helper to initialize and explicitly authorize Google Sheets API
async function getSheetsClient() {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  let rawKey = process.env.GOOGLE_PRIVATE_KEY;
  const sheetId = process.env.GOOGLE_SHEET_ID;

  if (!email || !rawKey || !sheetId) {
    throw new Error(
      `CONFIG_ERROR: Email loaded: ${email ? "YES" : "NO"} | ` +
      `Private Key loaded: ${rawKey ? "YES" : "NO"} | ` +
      `Sheet ID loaded: ${sheetId ? "YES" : "NO"}`
    );
  }

  // 1. Log properties of the key before cleaning
  const rawLength = rawKey.length;
  const startsWithQuote = rawKey.startsWith('"');
  const endsWithQuote = rawKey.endsWith('"');

  // 2. Clean the key safely
  let cleanPrivateKey = rawKey.trim();
  if (cleanPrivateKey.startsWith('"') && cleanPrivateKey.endsWith('"')) {
    cleanPrivateKey = cleanPrivateKey.substring(1, cleanPrivateKey.length - 1);
  }
  
  // Replace escaped newlines with actual newline characters
  cleanPrivateKey = cleanPrivateKey.replace(/\\n/g, '\n');

  const cleanLength = cleanPrivateKey.length;

  // 3. Fallback check: If the key somehow became empty, halt and explain why
  if (!cleanPrivateKey || cleanLength === 0) {
    throw new Error(
      `KEY_EMPTY_ERROR: The private key became empty after processing. ` +
      `Raw Length: ${rawLength} | Clean Length: ${cleanLength} | ` +
      `Started with quote: ${startsWithQuote} | Ended with quote: ${endsWithQuote}`
    );
  }

  try {
    const auth = new google.auth.JWT(
      email,
      null,
      cleanPrivateKey,
      ['https://www.googleapis.com/auth/spreadsheets']
    );

    await auth.authorize();
    return google.sheets({ version: 'v4', auth });
  } catch (authError) {
    // Catch auth failures specifically and print out diagnostic metadata of the key
    throw new Error(
      `AUTH_FAILED: ${authError.message} (Key Details -> Raw Length: ${rawLength}, ` +
      `Clean Length: ${cleanLength}, Key Starts With: "${cleanPrivateKey.substring(0, 30)}...", ` +
      `Key Ends With: "...${cleanPrivateKey.substring(cleanPrivateKey.length - 20)}")`
    );
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-device-api-key');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const sheets = await getSheetsClient();
    const spreadsheetId = process.env.GOOGLE_SHEET_ID.trim();

    // ==========================================
    // 1. HANDLE ESP32 INCOMING DATA (POST)
    // ==========================================
    if (req.method === 'POST') {
      const incomingApiKey = req.headers['x-device-api-key'];
      if (incomingApiKey !== process.env.DEVICE_API_KEY) {
        return res.status(401).json({ error: 'Unauthorized: Invalid API Key' });
      }

      const { temperature, humidity, ageWeeks } = req.body;
      const timestamp = new Date().toISOString();
      const thi = (0.8 * temperature) + ((humidity / 100.0) * (temperature - 14.4)) + 46.4;
      const weekLabel = `Week ${Math.floor(ageWeeks)}`;

      await sheets.spreadsheets.values.append({
        spreadsheetId,
        range: 'Readings!A:F',
        valueInputOption: 'USER_ENTERED',
        requestBody: {
          values: [[timestamp, temperature, humidity, thi.toFixed(2), ageWeeks.toFixed(2), weekLabel]]
        }
      });

      return res.status(200).json({ status: 'success', message: 'Data logged successfully' });
    }

    // ==========================================
    // 2. HANDLE DASHBOARD / ESP32 FETCH (GET)
    // ==========================================
    if (req.method === 'GET') {
      const [readingsResponse, configResponse] = await Promise.all([
        sheets.spreadsheets.values.get({ spreadsheetId, range: 'Readings!A:F' }),
        sheets.spreadsheets.values.get({ spreadsheetId, range: 'Config!A2:B2' }).catch(() => null)
      ]);

      let dob = "2026-07-01";
      if (configResponse && configResponse.data.values && configResponse.data.values[0]) {
        const row = configResponse.data.values[0];
        if (row[0] === 'dob' && row[1]) {
          dob = row[1];
        }
      }

      return res.status(200).json({
        dob: dob,
        api_status: "active_v2",
        data: readingsResponse.data.values || []
      });
    }

    return res.status(405).json({ error: 'Method not supported' });

  } catch (error) {
    console.error('API Error:', error.message);
    return res.status(500).json({
      error: "server_error",
      details: error.message
    });
  }
}