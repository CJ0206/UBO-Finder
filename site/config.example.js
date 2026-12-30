/* Copy this file to config.js and change what you need. Every setting is optional.
 * config.js is ignored by Git, so your details stay out of the repository.
 * NEVER put your Companies House API key here: visitors can read this file. */
window.UBO_CONFIG = {
  // Name shown in the header, browser tab and downloads
  siteName: 'UBO Finder',

  // Your name or website, shown in the footer of PDF and Excel files. The PDF uses siteName if this is empty.
  reportLabel: '',

  // Makes that name a link in the PDF footer, e.g. 'https://ubo.example.com/'
  reportUrl: '',

  // Shown after the copyright sign. The year is added automatically.
  owner: '',

  // Logo for the header and PDF, in the site folder. It sits on black, so use a light one.
  logo: 'logo.svg',

  // Where the Nginx proxy is. Keep this unless the API is on a different domain.
  apiBase: '/companies-house-api',

  // Contact link in the footer and error messages, e.g. { label: 'Contact us', url: 'https://example.com/contact' }
  support: null,

  // Donation link in the footer, e.g. { label: 'Buy me a coffee', url: 'https://example.com/donate', image: 'badge.png' }
  // image is optional. Without it, the label is shown as a button.
  donate: null,

  // Footer of the pop-ups, e.g. { label: 'Powered by Raspberry Pi', image: 'custom/raspberry-pi.svg' }
  // image is optional. Without this setting, the pop-ups have no footer.
  poweredBy: null,

  // Google Analytics 4 ID, e.g. 'G-XXXXXXXXXX'. Leave empty for no analytics and no cookie banner.
  gaId: '',

  // Extra rows for the Cookie info page: [name, type, what it does, how long it lasts]
  extraCookies: []
};
