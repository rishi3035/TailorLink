const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const rootDirectory = __dirname;
const bookingsFile = path.join(rootDirectory, 'data', 'bookings.json');
const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || '127.0.0.1';
const allowedServices = new Set([
  'Hemming',
  'Waist or taper adjustment',
  'Zipper replacement',
  'Button, seam, or minor repair',
  'Dress or formalwear adjustment'
]);
const allowedTurnarounds = new Set([
  'Standard · 3–5 days',
  'Priority · 48 hours',
  'Urgent · subject to availability'
]);

function sendJson(response, statusCode, body) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  response.end(JSON.stringify(body));
}

function ensureBookingsFile() {
  fs.mkdirSync(path.dirname(bookingsFile), { recursive: true });
  if (!fs.existsSync(bookingsFile)) {
    fs.writeFileSync(bookingsFile, '[]\n');
  }
}

function readBookings() {
  ensureBookingsFile();
  return JSON.parse(fs.readFileSync(bookingsFile, 'utf8'));
}

function writeBookings(bookings) {
  ensureBookingsFile();
  fs.writeFileSync(bookingsFile, `${JSON.stringify(bookings, null, 2)}\n`);
}

function collectJson(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    request.on('data', chunk => {
      body += chunk;
      if (body.length > 100000) {
        reject(new Error('Request body is too large.'));
        request.destroy();
      }
    });
    request.on('end', () => {
      try {
        resolve(JSON.parse(body || '{}'));
      } catch {
        reject(new Error('Request body must be valid JSON.'));
      }
    });
    request.on('error', reject);
  });
}

function validateBooking(payload) {
  if (!allowedServices.has(payload.service)) return 'Choose a valid service.';
  if (!allowedTurnarounds.has(payload.turnaround)) return 'Choose a valid turnaround.';
  if (typeof payload.pickupRequired !== 'boolean') return 'Pickup preference is required.';
  if (typeof payload.pickupLocation !== 'string' || payload.pickupLocation.trim().length < 3) return 'Enter a pickup location.';
  if (typeof payload.garmentType !== 'string' || payload.garmentType.trim().length < 2) return 'Enter a garment type.';
  if (!Number.isInteger(payload.estimatedPrice) || payload.estimatedPrice < 8 || payload.estimatedPrice > 250) return 'Estimated price is outside the available range.';
  return null;
}

function sendFile(requestPath, response) {
  const requestedFile = requestPath === '/' ? 'index.html' : decodeURIComponent(requestPath.slice(1));
  const safeFile = path.normalize(requestedFile).replace(/^(\.\.([/\\]|$))+/, '');
  const filePath = path.join(rootDirectory, safeFile);
  if (!filePath.startsWith(rootDirectory)) {
    response.writeHead(403).end('Forbidden');
    return;
  }
  fs.readFile(filePath, (error, file) => {
    if (error) {
      response.writeHead(error.code === 'ENOENT' ? 404 : 500).end(error.code === 'ENOENT' ? 'Not found' : 'Server error');
      return;
    }
    const extension = path.extname(filePath);
    const type = extension === '.html' ? 'text/html; charset=utf-8' : extension === '.js' ? 'text/javascript; charset=utf-8' : 'application/octet-stream';
    response.writeHead(200, { 'Content-Type': type });
    response.end(file);
  });
}

const server = http.createServer(async (request, response) => {
  const requestUrl = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  if (request.method === 'GET' && requestUrl.pathname === '/api/health') {
    sendJson(response, 200, { status: 'ok' });
    return;
  }
  if (request.method === 'GET' && requestUrl.pathname === '/api/bookings') {
    sendJson(response, 200, { bookings: readBookings() });
    return;
  }
  if (request.method === 'POST' && requestUrl.pathname === '/api/bookings') {
    try {
      const payload = await collectJson(request);
      const validationError = validateBooking(payload);
      if (validationError) {
        sendJson(response, 422, { error: validationError });
        return;
      }
      const booking = {
        id: `TL-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        service: payload.service,
        turnaround: payload.turnaround,
        pickupRequired: payload.pickupRequired,
        pickupLocation: payload.pickupLocation.trim(),
        garmentType: payload.garmentType.trim(),
        estimatedPrice: payload.estimatedPrice,
        status: 'Awaiting vendor assignment',
        createdAt: new Date().toISOString()
      };
      const bookings = readBookings();
      bookings.unshift(booking);
      writeBookings(bookings);
      sendJson(response, 201, { booking });
    } catch (error) {
      sendJson(response, 400, { error: error.message || 'Unable to save booking.' });
    }
    return;
  }
  if (request.method === 'GET') {
    sendFile(requestUrl.pathname, response);
    return;
  }
  response.writeHead(405, { Allow: 'GET, POST' }).end('Method not allowed');
});

if (require.main === module) {
  server.listen(port, host, () => {
    console.log(`TailorLink is running at http://${host}:${port}`);
  });
}

module.exports = { readBookings, validateBooking, writeBookings };
