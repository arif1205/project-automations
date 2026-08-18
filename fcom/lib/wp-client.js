/**
 * Minimal WordPress client: form login (wp-login.php), cookie jar,
 * wp_rest nonce scraping, and authenticated REST calls.
 * Zero dependencies — uses global fetch with manual redirect handling
 * so Set-Cookie headers on 302 hops are captured.
 */
export class WPClient {
  constructor(baseUrl, restNamespace) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.restNamespace = restNamespace;
    this.cookies = new Map();
    this.nonce = null;
  }

  cookieHeader() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  /** Seed the jar from a browser-copied "k=v; k2=v2" cookie string (Google/SSO logins). */
  setCookieString(str) {
    for (const pair of str.split(/;\s*/)) {
      const eq = pair.indexOf('=');
      if (eq === -1) continue;
      this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  }

  isLoggedIn() {
    return [...this.cookies.keys()].some((k) => k.startsWith('wordpress_logged_in_'));
  }

  storeCookies(response) {
    const setCookies = response.headers.getSetCookie?.() || [];
    for (const raw of setCookies) {
      const [pair] = raw.split(';');
      const eq = pair.indexOf('=');
      if (eq === -1) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (value === 'deleted' || raw.toLowerCase().includes('expires=thu, 01 jan 1970')) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  async rawFetch(url, options = {}, maxRedirects = 5) {
    const headers = {
      'User-Agent': 'Mozilla/5.0 (Macintosh) fcom-triage/1.0',
      Cookie: this.cookieHeader(),
      ...options.headers,
    };
    const response = await fetch(url, { ...options, headers, redirect: 'manual' });
    this.storeCookies(response);
    if ([301, 302, 303, 307, 308].includes(response.status) && maxRedirects > 0) {
      const location = response.headers.get('location');
      if (location) {
        const next = new URL(location, url).toString();
        return this.rawFetch(next, { method: 'GET' }, maxRedirects - 1);
      }
    }
    return response;
  }

  async login(username, password) {
    // Prime the test cookie like a browser would.
    await this.rawFetch(`${this.baseUrl}/wp-login.php`, { method: 'GET' });
    this.cookies.set('wordpress_test_cookie', 'WP%20Cookie%20check');

    const body = new URLSearchParams({
      log: username,
      pwd: password,
      rememberme: 'forever',
      'wp-submit': 'Log In',
      redirect_to: `${this.baseUrl}/`,
      testcookie: '1',
    });

    await this.rawFetch(`${this.baseUrl}/wp-login.php`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    if (!this.isLoggedIn()) {
      throw new Error(
        `Login failed for ${username} @ ${this.baseUrl} — no wordpress_logged_in cookie. Check credentials.`
      );
    }
    return true;
  }

  extractNonce(html) {
    // wp_create_nonce('wp_rest') embedded in portal page JS vars.
    // Try explicit keys first, then any 10-char nonce-looking value.
    const patterns = [
      /["']rest_nonce["']\s*:\s*["']([a-zA-Z0-9]+)["']/,
      /["']nonce["']\s*:\s*["']([a-zA-Z0-9]{8,12})["']/,
      /nonce=([a-zA-Z0-9]{10})/,
    ];
    for (const re of patterns) {
      const m = html.match(re);
      if (m) return m[1];
    }
    return null;
  }

  async fetchNonce(paths) {
    for (const path of paths) {
      try {
        const res = await this.rawFetch(`${this.baseUrl}${path}`, { method: 'GET' });
        if (!res.ok) continue;
        const html = await res.text();
        const nonce = this.extractNonce(html);
        if (nonce) {
          this.nonce = nonce;
          return nonce;
        }
      } catch {
        // try next path
      }
    }
    throw new Error(`Could not extract wp_rest nonce from ${this.baseUrl} (tried: ${paths.join(', ')})`);
  }

  restUrl(path, query) {
    // Some sites 404 the pretty /wp-json/ prefix (e.g. hardened rewrites);
    // the ?rest_route= query form always works. Style is sticky once detected.
    if (this.restStyle === 'query') {
      const params = new URLSearchParams(query || {});
      params.set('rest_route', `/${this.restNamespace}${path}`);
      return `${this.baseUrl}/?${params}`;
    }
    let url = `${this.baseUrl}/wp-json/${this.restNamespace}${path}`;
    if (query) url += `?${new URLSearchParams(query)}`;
    return url;
  }

  buildOptions(method, body) {
    const options = {
      method,
      headers: {
        'X-WP-Nonce': this.nonce,
        Accept: 'application/json',
      },
    };
    // Some servers (nginx) reject PUT/PATCH/DELETE at the edge; WP REST honors
    // X-HTTP-Method-Override on POST. Sticky once a 405 is seen.
    if (this.methodOverride && !['GET', 'POST'].includes(method)) {
      options.method = 'POST';
      options.headers['X-HTTP-Method-Override'] = method;
    }
    if (body) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    return options;
  }

  async rest(method, path, body = null, query = null) {
    let url = this.restUrl(path, query);
    let response = await this.rawFetch(url, this.buildOptions(method, body));
    let text = await response.text();

    if (response.status === 404 && this.restStyle !== 'query' && !text.trimStart().startsWith('{')) {
      this.restStyle = 'query';
      url = this.restUrl(path, query);
      response = await this.rawFetch(url, this.buildOptions(method, body));
      text = await response.text();
    }

    if (response.status === 405 && !this.methodOverride && !['GET', 'POST'].includes(method)) {
      this.methodOverride = true;
      response = await this.rawFetch(url, this.buildOptions(method, body));
      text = await response.text();
    }

    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`Non-JSON response from ${method} ${url} (HTTP ${response.status}): ${text.slice(0, 300)}`);
    }
    if (!response.ok) {
      throw new Error(`${method} ${url} failed (HTTP ${response.status}): ${JSON.stringify(data).slice(0, 500)}`);
    }
    return data;
  }
}
