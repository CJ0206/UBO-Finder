# UBO Finder <a href='https://ko-fi.com/christianjameswatkins' target='_blank'><img height='35' align='right' style='border:0px;height:46px;' src='https://storage.ko-fi.com/cdn/kofi1.png?v1' border='0' alt='Buy Me a Coffee at ko-fi.com' /></a>

A website you host on your own server that traces who ultimately owns a UK company. Enter a company name or number, and it follows each corporate owner through the [Companies House API](https://developer.company-information.service.gov.uk/) until every route ends.

- Follows parent companies at any depth, and stops safely when companies own each other
- Matches inconsistent countries and company numbers, and checks names so it doesn't follow the wrong company
- Explains why a route ends: a person, overseas company, public body, another register or no owner listed
- Downloads as PDF, Excel or CSV
- Plain HTML, CSS and JavaScript, with no build step and no database

## What you need

- A server with [Nginx](https://nginx.org/) 1.18 or later
- A free Companies House API key

This can't run on GitHub Pages or other static hosting. The API key must stay secret, so Nginx on your server adds it to each lookup and visitors never see it. A Raspberry Pi or small virtual server is enough.

## Set it up

These commands are for Debian, Ubuntu and Raspberry Pi OS.

### 1. Get the files

On your server:

```bash
sudo git clone https://github.com/CJ0206/UBO-Finder.git /var/www/ubo-finder
```

Or choose **Code**, then **Download ZIP** on GitHub, and unzip it to `/var/www/ubo-finder`. To update later, download it again and keep your `site/config.js` and `site/custom/`.

### 2. Get an API key

1. Sign in or register on the [Companies House Developer Hub](https://developer.company-information.service.gov.uk/get-started).
2. On [Your applications](https://developer.company-information.service.gov.uk/manage-applications), create an application for the live environment.
3. Create a key for it and choose the **API key** type. If you restrict it to IP addresses, use your server's public address.

### 3. Add your API key

Keep the key outside the website folder and out of Git.

```bash
sudo cp /var/www/ubo-finder/nginx/ubo-finder-key.conf.example /etc/nginx/ubo-finder-key.conf
sudo chown root:root /etc/nginx/ubo-finder-key.conf
sudo chmod 600 /etc/nginx/ubo-finder-key.conf
```

Companies House uses the key as a username with a blank password, so it needs a colon on the end before encoding. This asks for your key without saving it in your command history:

```bash
read -rsp "API key: " KEY; echo; printf '%s:' "$KEY" | base64 -w0; echo; unset KEY
```

Open the file and replace `REPLACE_WITH_BASE64_KEY` with the result:

```bash
sudo nano /etc/nginx/ubo-finder-key.conf
```

Base64 is not encryption. Anyone who has the encoded text has your key.

### 4. Set up Nginx

```bash
sudo cp /var/www/ubo-finder/nginx/ubo-finder.conf /etc/nginx/conf.d/
sudo nano /etc/nginx/conf.d/ubo-finder.conf   # change server_name
sudo nginx -t && sudo systemctl reload nginx
```

Check that it works, using your own address:

```bash
curl http://ubo.example.com/companies-house-api/company/00445790
```

You should get JSON that includes `"company_name":"TESCO PLC"`. You don't send the key yourself.

Before you make the site public, add HTTPS, for example with [Certbot](https://certbot.eff.org/).

### 5. Add your details (optional)

The site works without this step. To add your name, logo, contact link, donation link or Google Analytics:

```bash
cd /var/www/ubo-finder/site
sudo cp config.example.js config.js
sudo nano config.js
```

Each setting is explained in the file. Without a `config.js`, the browser console shows one harmless 404 for it. Git ignores `config.js` and the `site/custom/` folder, so your details and images stay out of the repository. **Never put your API key in `config.js`**, because visitors can read it.

## Google Analytics

Analytics is off unless you set `gaId`. When it is on, visitors see a cookie banner, and Google's script loads only if they accept. If you add analytics another way, such as through Cloudflare, this banner doesn't control it. You are responsible for meeting the privacy rules that apply to you.

## If the API is on another domain

Set `apiBase` in `config.js` to its full address. Then allow only your site by adding this inside the lookup `location` in the Nginx file for the API:

```nginx
add_header Access-Control-Allow-Origin "https://ubo.example.com" always;
```

Also add the API's address to `connect-src` in the site's `Content-Security-Policy`. Don't use `*`, because it lets any website use your key's allowance.

## Behind Cloudflare or another proxy

Nginx sees the proxy's address, so all visitors share one speed limit. Set up Nginx's [real IP module](https://nginx.org/en/docs/http/ngx_http_realip_module.html) to fix this. Clear the proxy's cache after an update.

## Update it

```bash
cd /var/www/ubo-finder && sudo git pull
```

Check [CHANGELOG.md](CHANGELOG.md), and compare `nginx/ubo-finder.conf` with your copy.

## Problems

| What you see | What to check |
|---|---|
| "The request was refused (401)" | The encoded key is wrong. Encode it again with the colon on the end |
| "The request was refused (403)" | Your key's IP or domain restrictions |
| "Companies House could not be reached" | Nginx is running, `apiBase` is right, and the server can reach the internet |
| "The request limit has been reached" | Companies House allows 600 requests per 5 minutes for each application. Large groups use about 2 requests per company |
| 404 for every lookup | The lookup `location` is in your Nginx file, and `apiBase` is `/companies-house-api` |
| Nginx says a certificate file is missing | Your system keeps CA certificates elsewhere. Change `proxy_ssl_trusted_certificate` |
| An old version still shows | Reload with Ctrl+F5, and clear any proxy cache |

## What it can't do

- Results are only as good as the records companies file. Check the [official register](https://find-and-update.company-information.service.gov.uk/) before you rely on them. This is not legal or compliance advice.
- Percentages are the bands declared at each step. They are not a calculated share of the company searched.
- Companies House holds no ownership data for most overseas companies, so those routes usually end there.
- A search stops at 150 companies to protect your API allowance. Change `MAX_COMPANIES` in `site/ubo.js`.

## People's information

The site shows what Companies House publishes and can't hide or correct anyone's details. The homepage explains this and links to the official guidance on [removing personal details](https://www.gov.uk/guidance/removing-your-home-address-from-the-companies-house-register), [protecting your details](https://www.gov.uk/guidance/apply-to-protect-your-details-on-the-companies-house-register) and [contacting Companies House](https://www.gov.uk/find-contact-details-companies-house).

The code doesn't store searches. Nginx access logs do record them, along with visitors' IP addresses, unless you turn that off.

## What's in the repository

| Path | Contents |
|---|---|
| `site/` | The website. This is the only folder Nginx should serve |
| `site/ubo.js` | Clean-up rules, API requests, tracing and the page |
| `site/ubo-exports.js` | PDF, Excel and CSV downloads |
| `site/config.example.js` | Settings to copy to `config.js` |
| `nginx/` | Server configuration and the API key template |
| `tests/` | Automatic tests |
| `docs/test-companies.md` | Real companies for checking unusual cases |

## Tests

```bash
node --test
```

You only need this if you change the code. It needs Node.js 22 or later and nothing else.

If you change a file in `site/`, update the `?v=` number in `index.html` so visitors get the new copy.

## Support this project

If you find it useful, you can [buy me a coffee on Ko-fi](https://ko-fi.com/christianjameswatkins). The website itself has no donation link unless you add your own in `config.js`.

## Licence

UBO Finder is free software under the [GNU General Public License v3](LICENSE). The included libraries and fonts have their own licences, listed in [licenses](licenses/README.md).

This project is not affiliated with or endorsed by Companies House.
