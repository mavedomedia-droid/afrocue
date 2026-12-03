/* ============================================================
   afrocue.js — shared script for all AfroCue pages
   ============================================================ */

// 👇 Set your Google Apps Script URL once here
var AFROCUE_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbz0ZhY4LR_7gY_o6nGS9JpfFx6DzAYd47QY8R91-nV2s2DKoMjXgLVZRkdIOd8Wx1Nz/exec';

/* 👇 The Clayface guestlist runs on its OWN deployment, bound to its own
   spreadsheet, so it has its own URL. Keeping it separate means the
   guestlist cannot break the main site and a main-site redeploy cannot
   break the guestlist.

   Paste the /exec URL from the standalone Guestlist script here.
   Deploy > New deployment > Web app > Execute as: Me,
   Who has access: Anyone. glCheck() in that script prints the URL too. */
var AFROCUE_GUESTLIST_URL = 'https://script.google.com/macros/s/AKfycbw--OAhMb-KiIXLdctov7p6eFO2U8jVxnQc158fTbKQO7gf9tC2qPEGRhbjaMzLPonzyA/exec';

/* The content sheet's script (the Instagram pulls), read by the admin's
   Pulls screen. This is the /exec address of the "Content Sheet AFROCUE"
   deployment. Left empty, the Pulls screen says so and the rest of the
   admin still works. */
var AFROCUE_CONTENT_URL = 'https://script.google.com/macros/s/AKfycbypXe1SwtPJdfEXst-EBUWWGlyJUgzt8_v_7rUDw4HDMxrtjkCJvo3Tn_7r5RqyFNwx/exec';

// Expose it for pages that expect different names
window.AFROCUE_SCRIPT_URL    = AFROCUE_SCRIPT_URL;
window.AFROCUE_GUESTLIST_URL = AFROCUE_GUESTLIST_URL;
window.AFROCUE_CONTENT_URL   = AFROCUE_CONTENT_URL;
window.AFROCUE_CONFIG = {
  scriptUrl:    AFROCUE_SCRIPT_URL,
  guestlistUrl: AFROCUE_GUESTLIST_URL,
  contentUrl:   AFROCUE_CONTENT_URL
};

// Helper to get the URL from any page
function getAfroCueScriptUrl() {
  return AFROCUE_SCRIPT_URL;
}

// Same, for the guestlist deployment
function getAfroCueGuestlistUrl() {
  return AFROCUE_GUESTLIST_URL;
}

// Same, for the content sheet deployment (the admin's Pulls screen)
function getAfroCueContentUrl() {
  return AFROCUE_CONTENT_URL;
}

// Simple submit function (URL-encoded, no-cors)
function submitToGAS(data) {
  var body = 'payload=' + encodeURIComponent(JSON.stringify(data));
  return fetch(AFROCUE_SCRIPT_URL, {
    method: 'POST',
    mode: 'no-cors',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body
  });
}

// Fire signup event for GTM
function fireSignupEvent(data) {
  try {
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({
      event: 'order_created_before_payment',
      source: data.source || 'unknown',
      email: data.email || '',
      phone: data.phone || '',
      name: data.name || '',
      instagram: data.instagram || ''
    });
  } catch (err) {
    console.warn('AfroCue: dataLayer push failed', err);
  }
}
