// Netlify serverless function — creates a Stripe Checkout Session for the hidden
// Halloween pre-order page (/halloween/). The Stripe SECRET key stays here on the
// server and is NEVER exposed to the browser.
//
// SETUP (Netlify → Site configuration → Environment variables):
//   STRIPE_SECRET_KEY = sk_live_...   (or sk_test_... while testing)
//   Get it from the Stripe Dashboard → Developers → API keys.
//
// SECURITY: the browser only sends { sku, qty } per item. This function looks up
// the price from its OWN table below, so a customer can never change the amount.
//
// ====================================================================
//  >>> PRICES — in øre (DKK cents). 100 øre = 1,00 kr. 0 = NOT SET YET.
//      Fill these with the real prices, then redeploy.
//      Keep them identical to the PRICES map in /halloween/index.html.
// ====================================================================
const PRICES = {
  meat_large: 0,   // Pumpkin & pancetta lasagne, large tray (12 portions)
  meat_small: 0,   // Pumpkin & pancetta lasagne, small tray (6 portions)
  veg_large:  0,   // Pumpkin lasagne (vegetarian), large tray (12 portions)
  veg_small:  0,   // Pumpkin lasagne (vegetarian), small tray (6 portions)
  tira_large: 0,   // Tiramisù, large tray (12 portions)
  tira_small: 0    // Tiramisù, small tray (6 portions)
};
const NAMES = {
  meat_large: 'Pumpkin & pancetta lasagne (large tray, 12 portions)',
  meat_small: 'Pumpkin & pancetta lasagne (small tray, 6 portions)',
  veg_large:  'Pumpkin lasagne, vegetarian (large tray, 12 portions)',
  veg_small:  'Pumpkin lasagne, vegetarian (small tray, 6 portions)',
  tira_large: 'Tiramisù (large tray, 12 portions)',
  tira_small: 'Tiramisù (small tray, 6 portions)'
};
// >>> PICKUP POINTS — replace with the real locations, addresses and times. <<<
const PICKUPS = {
  A: 'Location A, Address A, pickup 00:00',
  B: 'Location B, Address B, pickup 00:00',
  C: 'Location C, Address C, pickup 00:00',
  D: 'Location D, Address D, pickup 00:00'
};

const JSON_HEADERS = { 'Content-Type': 'application/json' };
function reply(obj, code) { return { statusCode: code || 200, headers: JSON_HEADERS, body: JSON.stringify(obj) }; }

exports.handler = async function (event) {
  if (event.httpMethod !== 'POST') return reply({ error: 'method_not_allowed' }, 405);

  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) return reply({ error: 'not_configured' });

  let body;
  try { body = JSON.parse(event.body || '{}'); } catch (e) { return reply({ error: 'bad_request' }); }

  const name = String(body.name || '').trim().slice(0, 120);
  const email = String(body.email || '').trim().slice(0, 160);
  const phone = String(body.phone || '').trim().slice(0, 40);
  const pickup = String(body.pickup || '');
  const items = Array.isArray(body.items) ? body.items : [];

  if (!name || !email || email.indexOf('@') < 0) return reply({ error: 'missing_contact' });
  if (!PICKUPS[pickup]) return reply({ error: 'missing_pickup' });

  // Build Stripe line items from the SERVER price table.
  const params = new URLSearchParams();
  params.append('mode', 'payment');
  let i = 0;
  for (const it of items) {
    const sku = String(it && it.sku || '');
    const qty = Math.min(20, Math.max(0, parseInt(it && it.qty, 10) || 0));
    if (qty <= 0 || !(sku in PRICES)) continue;
    const amount = PRICES[sku];
    if (!amount || amount <= 0) return reply({ error: 'prices_not_set' });
    params.append('line_items[' + i + '][price_data][currency]', 'dkk');
    params.append('line_items[' + i + '][price_data][unit_amount]', String(amount));
    params.append('line_items[' + i + '][price_data][product_data][name]', NAMES[sku]);
    params.append('line_items[' + i + '][quantity]', String(qty));
    i++;
  }
  if (i === 0) return reply({ error: 'empty_cart' });

  const proto = event.headers['x-forwarded-proto'] || 'https';
  const host = event.headers.host;
  const base = proto + '://' + host;

  params.append('success_url', base + '/halloween/success/?s={CHECKOUT_SESSION_ID}');
  params.append('cancel_url', base + '/halloween/');
  params.append('customer_email', email);
  params.append('phone_number_collection[enabled]', 'true');
  params.append('metadata[order]', 'Halloween pre-order, 31 Oct');
  params.append('metadata[pickup_point]', PICKUPS[pickup]);
  params.append('metadata[customer_name]', name);
  params.append('metadata[customer_phone]', phone);

  try {
    const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + secret,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: params.toString()
    });
    const data = await res.json();
    if (data && data.error) return reply({ error: 'stripe_error', message: data.error.message });
    return reply({ url: data.url });
  } catch (e) {
    return reply({ error: 'stripe_request_failed' });
  }
};
