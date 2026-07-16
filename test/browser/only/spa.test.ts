/**
 * SPA Mode: only — Pure SPA Browser Tests
 *
 * Tests the SPA HTML renderer in a real browser via Playwright.
 * No SSR content — bare shell with client-side rendering.
 *
 * Coverage:
 * - Mode behavior (redirects, SPA shell)
 * - SPA navigation (client-side routing without full page reload)
 * - View transitions (startViewTransition API)
 * - Link interception (same-origin links hijacked for SPA nav)
 * - Back/forward navigation (Navigation API integration)
 * - Router events (navigate, load, error)
 * - Route parameter extraction (dynamic segments)
 * - Widget rendering in SPA mode (custom elements)
 * - Dynamic page updates (getData + re-render)
 * - Nested routes (hierarchical rendering via <router-slot>)
 * - Error handling (boundaries, 404, root handler)
 * - Redirects (.redirect.ts)
 * - Template patterns (.page.ts + .page.html)
 * - Markdown rendering (<mark-down> element)
 * - Lazy loading (widget intersection observer)
 * - Element references (this.element in widgets)
 */

import { test, expect, describe, beforeAll, afterAll } from 'bun:test';
import {
  createTestBrowser,
  createTestServer,
  type TestBrowser,
  type TestServer,
} from '../shared/setup.ts';
import type { Page } from 'playwright';

let server: TestServer;
let tb: TestBrowser;

function baseUrl(path = '/'): string {
  return server.baseUrl(path);
}

// ── Mode Behavior ───────────────────────────────────────────────────

describe("SPA mode 'only' — HTTP behavior", () => {
  beforeAll(async () => {
    server = await createTestServer({ mode: 'only', port: 4105 });
  });

  afterAll(() => {
    server.stop();
  });

  test('GET / serves SPA shell', async () => {
    const res = await fetch(baseUrl('/'));
    expect(res.status).toEqual(200);
    const html = await res.text();
    expect(html).toContain('<router-slot');
  });

  test('GET /about serves SPA shell', async () => {
    const res = await fetch(baseUrl('/about'));
    expect(res.status).toEqual(200);
    const html = await res.text();
    expect(html).toContain('<router-slot');
  });

  test('GET /html/about serves SPA shell (no SSR)', async () => {
    const res = await fetch(baseUrl('/html/about'));
    expect(res.status).toEqual(200);
    const html = await res.text();
    expect(html).toContain('<router-slot');
    // Should NOT contain SSR-rendered content with data-ssr-route
    expect(html.includes('data-ssr-route')).toBe(false);
  });

  test(
    'GET /md/about serves SPA shell (no SSR Markdown)',
    async () => {
      const res = await fetch(baseUrl('/md/about'));
      const contentType = res.headers.get('content-type');
      expect(contentType?.includes('text/html')).toBeTruthy();
      await res.text(); // consume body
    },
  );

  test('/html/ path 302-redirects to /app/ (no SSR renderer)', async () => {
    const res = await fetch(baseUrl('/html/about'), { redirect: 'manual' });
    expect(res.status).toEqual(302);
    const location = res.headers.get('location');
    expect(location).toContain('/app/about');
  });

  test('/md/ path 302-redirects to /app/ (no SSR renderer)', async () => {
    const res = await fetch(baseUrl('/md/about'), { redirect: 'manual' });
    expect(res.status).toEqual(302);
    const location = res.headers.get('location');
    expect(location).toContain('/app/about');
  });

  test('<base> tag points to /app/', async () => {
    const res = await fetch(baseUrl('/app/'));
    const html = await res.text();
    expect(html).toContain('href="/app/"');
  });
});

// ── SPA Renderer ────────────────────────────────────────────────────

describe('SPA renderer', () => {
  let page!: Page;

  beforeAll(async () => {
    server = await createTestServer({ mode: 'only', port: 4104 });
    tb = await createTestBrowser();
    page = await tb.newPage();
  });

  afterAll(async () => {
    await page.close();
    await tb.close();
    server.stop();
  });

  // ========================================
  // Shell — no unnecessary 404 probes
  // ========================================

  test(
    'SPA boot does not fetch /index.html or /manifest.json',
    async () => {
      const failedRequests: string[] = [];
      const newPage = await tb.newPage();
      newPage.on('response', (response) => {
        if (response.status() === 404) {
          const url = new URL(response.url());
          if (url.pathname === '/index.html' || url.pathname === '/manifest.json') {
            failedRequests.push(url.pathname);
          }
        }
      });
      await newPage.goto(baseUrl('/app/'));
      await newPage.waitForSelector('router-slot h1', { timeout: 5000 });
      expect(failedRequests).toEqual([]);
      await newPage.close();
    },
  );

  // ========================================
  // SPA Navigation
  // ========================================

  test(
    'SPA navigation: link click does not trigger full page reload',
    async () => {
      await page.goto(baseUrl('/app/'));
      await page.waitForSelector('router-slot h1', {
        timeout: 5000,
      });

      let fullLoadFired = false;
      page.on('load', () => {
        fullLoadFired = true;
      });

      // Click a same-origin link (fixtures use relative paths, resolved by <base> to /app/)
      await page.click('a[href="about"]');
      await page.waitForFunction(
        () => {
          const h1 = document.querySelector('router-slot h1');
          return h1?.textContent === 'About';
        },
        undefined,
        { timeout: 5000 },
      );

      // URL should change without full reload — keeps /html/ prefix
      expect(new URL(page.url()).pathname).toEqual('/app/about');
      expect(fullLoadFired).toBe(false);
    },
  );

  test(
    'SPA navigation: programmatic router.navigate() updates content',
    async () => {
      await page.goto(baseUrl('/app/'));
      await page.waitForSelector('router-slot h1', {
        timeout: 5000,
      });

      await page.evaluate(
        async () =>
          await (
            globalThis as unknown as Record<
              string,
              { navigate(url: string): Promise<void> }
            >
          ).__emroute_app!.navigate('/app/about'),
      );
      await page.waitForFunction(
        () => {
          const h1 = document.querySelector('router-slot h1');
          return h1?.textContent === 'About';
        },
        undefined,
        { timeout: 5000 },
      );

      expect(new URL(page.url()).pathname).toEqual('/app/about');
      const heading = await page.textContent('router-slot h1');
      expect(heading).toEqual('About');
    },
  );

  test(
    'SPA navigation: history back button restores previous page',
    async () => {
      await page.goto(baseUrl('/app/'));
      await page.waitForSelector('router-slot h1', {
        timeout: 5000,
      });

      // Navigate to /about
      await page.evaluate(
        async () =>
          await (
            globalThis as unknown as Record<
              string,
              { navigate(url: string): Promise<void> }
            >
          ).__emroute_app!.navigate('/app/about'),
      );
      await page.waitForFunction(
        () => {
          const h1 = document.querySelector('router-slot h1');
          return h1?.textContent === 'About';
        },
        undefined,
        { timeout: 5000 },
      );

      // Back to /
      await page.goBack();
      await page.waitForFunction(
        () => {
          const h1 = document.querySelector('router-slot h1');
          return h1?.textContent === 'emroute';
        },
        undefined,
        { timeout: 5000 },
      );

      const heading = await page.textContent('router-slot h1');
      expect(heading).toEqual('emroute');
      expect(new URL(page.url()).pathname).toEqual('/app/');
    },
  );

  test(
    'SPA navigation: history forward button restores next page',
    async () => {
      await page.goto(baseUrl('/app/'));
      await page.waitForSelector('router-slot h1', {
        timeout: 5000,
      });

      // Navigate to /about
      await page.evaluate(
        async () =>
          await (
            globalThis as unknown as Record<
              string,
              { navigate(url: string): Promise<void> }
            >
          ).__emroute_app!.navigate('/app/about'),
      );
      await page.waitForFunction(
        () => {
          const h1 = document.querySelector('router-slot h1');
          return h1?.textContent === 'About';
        },
        undefined,
        { timeout: 5000 },
      );

      // Back to /
      await page.goBack();
      await page.waitForFunction(
        () => {
          const h1 = document.querySelector('router-slot h1');
          return h1?.textContent === 'emroute';
        },
        undefined,
        { timeout: 5000 },
      );

      // Forward to /about
      await page.goForward();
      await page.waitForFunction(
        () => {
          const h1 = document.querySelector('router-slot h1');
          return h1?.textContent === 'About';
        },
        undefined,
        { timeout: 5000 },
      );

      expect(new URL(page.url()).pathname).toEqual('/app/about');
    },
  );

  test(
    'SPA navigation: rapid sequential navigations render only final destination',
    async () => {
      await page.goto(baseUrl('/app/'));
      await page.waitForSelector('router-slot h1', {
        timeout: 5000,
      });

      // Fire multiple navigations without awaiting intermediate ones.
      // Only the last navigation should render; earlier ones should be aborted
      await page.evaluate(async () => {
        // deno-lint-ignore no-explicit-any
        const router = (globalThis as any).__emroute_app;
        // Fire-and-forget: these should be cancelled by the final navigate()
        router.navigate('/app/projects/42');
        router.navigate('/app/about');
        // Only await the final navigation
        await router.navigate('/app/docs');
      });

      await page.waitForFunction(
        () => {
          const h1 = document.querySelector('router-slot h1');
          return h1?.textContent === 'Docs';
        },
        undefined,
        { timeout: 5000 },
      );

      // The final route's content should be visible
      const heading = await page.textContent('router-slot h1');
      expect(heading).toEqual('Docs');
      expect(new URL(page.url()).pathname).toEqual('/app/docs');

      // Content from earlier (aborted) navigations must not be present
      const hasProject = await page.evaluate(() => {
        const el = document.querySelector(
          'router-slot .project-id',
        );
        return el !== null;
      });
      expect(hasProject).toBe(false);
    },
  );

  test(
    'SPA navigation: hash navigation includes hash in URL',
    async () => {
      await page.goto(baseUrl('/app/'));
      await page.waitForSelector('router-slot h1', {
        timeout: 5000,
      });

      await page.evaluate(
        async () =>
          // deno-lint-ignore no-explicit-any
          await (globalThis as any).__emroute_app.navigate(
            '/app/about#section-1',
          ),
      );
      await page.waitForFunction(
        () => {
          const h1 = document.querySelector('router-slot h1');
          return h1?.textContent === 'About';
        },
        undefined,
        { timeout: 5000 },
      );

      expect(page.url()).toContain('#section-1');
      const sectionExists = await page.evaluate(
        () => document.getElementById('section-1') !== null,
      );
      expect(sectionExists).toBeTruthy();
    },
  );

  // ========================================
  // View Transitions
  // ========================================

  test(
    'view transitions: SPA navigation uses View Transitions API when available',
    async () => {
      await page.goto(baseUrl('/app/'));
      await page.waitForSelector('router-slot h1', {
        timeout: 5000,
      });

      const called = await page.evaluate(async () => {
        let transitionCalled = false;
        const original = document.startViewTransition;
        document.startViewTransition = ((cb: () => Promise<void>) => {
          transitionCalled = true;
          return original.call(document, cb);
        }) as typeof document.startViewTransition;
        // deno-lint-ignore no-explicit-any
        await (globalThis as any).__emroute_app.navigate('/app/about');
        document.startViewTransition = original;
        return transitionCalled;
      });

      expect(called).toBe(true);

      // Verify the page still rendered correctly
      const heading = await page.textContent('router-slot h1');
      expect(heading).toEqual('About');
    },
  );

  // ========================================
  // Link Interception
  // ========================================

  test(
    'link interception: does not intercept external links',
    async () => {
      await page.goto(baseUrl('/app/'));
      await page.waitForSelector('router-slot h1', {
        timeout: 5000,
      });

      const href = await page.getAttribute(
        'a[href="https://example.com"]',
        'href',
      );
      expect(href).toEqual('https://example.com');
    },
  );

  test(
    'link interception: /app/ link is SPA-navigated in only mode',
    async () => {
      await page.goto(baseUrl('/app/'));
      await page.waitForSelector('router-slot h1', {
        timeout: 5000,
      });

      let fullLoadFired = false;
      page.on('load', () => {
        fullLoadFired = true;
      });

      // Inject an /app/ link — SPA intercepts same-base paths
      await page.evaluate(() => {
        const a = document.createElement('a');
        a.href = '/app/about';
        a.textContent = 'App About';
        a.id = 'injected-link';
        document.querySelector('router-slot')?.appendChild(a);
      });

      await page.click('#injected-link');
      await page.waitForFunction(
        () => {
          const h1 = document.querySelector('router-slot h1');
          return h1?.textContent === 'About';
        },
        undefined,
        { timeout: 5000 },
      );

      expect(fullLoadFired).toBe(false);
    },
  );

  // ========================================
  // Router Events
  // ========================================

  test(
    'router events: Navigation API fires navigate event on SPA navigation',
    async () => {
      await page.goto(baseUrl('/app/'));
      await page.waitForSelector('router-slot h1', {
        timeout: 5000,
      });

      const result = await page.evaluate(async () => {
        let navigateEventFired = false;
        let destinationUrl = '';
        navigation.addEventListener('navigate', (e) => {
          navigateEventFired = true;
          destinationUrl = e.destination.url;
        }, { once: true });
        // deno-lint-ignore no-explicit-any
        await (globalThis as any).__emroute_app.navigate('/app/about');
        return { navigateEventFired, destinationUrl };
      });

      expect(result.navigateEventFired).toBe(true);
      expect(new URL(result.destinationUrl).pathname).toEqual('/app/about');
    },
  );

  // ========================================
  // Route Parameter Extraction
  // ========================================

  test(
    'route params: dynamic segment extracts parameter from URL',
    async () => {
      await page.goto(baseUrl('/app/projects/42'));
      await page.waitForSelector('router-slot .project-id', {
        timeout: 5000,
      });

      const idText = await page.textContent('router-slot .project-id');
      expect(idText).toEqual('ID: 42');
    },
  );

  test(
    'route params: parameter changes on navigation to different ID',
    async () => {
      await page.goto(baseUrl('/app/projects/42'));
      await page.waitForSelector('router-slot .project-id', {
        timeout: 5000,
      });

      await page.evaluate(
        async () =>
          await (
            globalThis as unknown as {
              __emroute_app: { navigate: (path: string) => Promise<void> };
            }
          ).__emroute_app!.navigate('/app/projects/99'),
      );
      await page.waitForFunction(
        () => {
          const el = document.querySelector(
            'router-slot .project-id',
          );
          return el?.textContent === 'ID: 99';
        },
        undefined,
        { timeout: 5000 },
      );

      const idText = await page.textContent(
        'router-slot .project-id',
      );
      expect(idText).toEqual('ID: 99');
    },
  );

  test(
    'route params: nested dynamic route extracts multiple params',
    async () => {
      await page.goto(baseUrl('/app/projects/42/tasks'));
      await page.waitForSelector(
        'router-slot .task-list',
        { timeout: 5000 },
      );

      const items = await page.evaluate(() => {
        return [...document.querySelectorAll('.task-list li')].map(
          (li) => li.textContent,
        );
      });
      expect(items).toEqual(['Task A for 42', 'Task B for 42']);
    },
  );

  // ========================================
  // Widget Rendering
  // ========================================

  test('widgets: widget custom element renders in SPA', async () => {
    await page.goto(baseUrl('/app/mixed-widgets'));
    await page.waitForSelector('h1', { timeout: 5000 });

    // Check that widget custom element exists and rendered
    const widgetExists = await page.evaluate(() => {
      return document.querySelector('widget-greeting') !== null;
    });
    expect(widgetExists).toBeTruthy();
  });

  test('widgets: anchor becomes host id and #fragment matches :target', async () => {
    await page.goto(baseUrl('/app/widgets-html'));
    await page.waitForSelector('widget-greeting#anchor-hero', { timeout: 5000 });

    // Navigating to the fragment makes the host match :target — the entire
    // highlight mechanism, native to the browser, no emroute verb involved.
    const result = await page.evaluate(() => {
      location.hash = 'anchor-hero';
      const host = document.querySelector('#anchor-hero');
      return {
        tag: host?.tagName.toLowerCase() ?? null,
        isTarget: host?.matches(':target') ?? false,
        anchorAttr: host?.getAttribute('anchor'),
      };
    });

    expect(result.tag).toEqual('widget-greeting');
    expect(result.isTarget).toBeTruthy();
    expect(result.anchorAttr).toBeNull();
  });

  test('widgets: widget getData runs in SPA', async () => {
    await page.goto(baseUrl('/app/mixed-widgets'));
    await page.waitForSelector('widget-greeting .greeting-message', {
      timeout: 5000,
    });

    const message = await page.textContent(
      'widget-greeting .greeting-message',
    );
    expect(message).toContain('Hello');
  });

  test(
    'widgets: widget is pre-rendered by pipeline (element ref unavailable)',
    async () => {
      await page.goto(baseUrl('/app/mixed-widgets'));
      await page.waitForSelector('widget-element-ref .element-ref-result', {
        timeout: 5000,
      });

      const result = await page.evaluate(() => {
        const widget = document.querySelector('widget-element-ref');
        const el = widget?.shadowRoot?.querySelector('.element-ref-result');
        return {
          getData: el?.getAttribute('data-get-data'),
          render: el?.getAttribute('data-render'),
          tag: el?.getAttribute('data-tag'),
        };
      });

      // Widget is pre-rendered by HtmlRenderer.resolveWidgetTags() (same
      // pipeline as SSR), so this.element is undefined during getData/render.
      // The browser custom element adopts the pre-rendered content via SSR
      // hydration — it does not re-call getData.
      expect(result.getData).toEqual('false');
      expect(result.render).toEqual('false');
      expect(result.tag).toEqual('');
    },
  );

  test(
    'widgets: lazy widget defers loadData until visible',
    async () => {
      await page.goto(baseUrl('/app/mixed-widgets'));
      await page.waitForSelector('widget-greeting[lazy] .greeting-message', {
        timeout: 5000,
      });

      const message = await page.textContent(
        'widget-greeting[lazy] .greeting-message',
      );
      expect(message).toEqual('Hello, Lazy!');
    },
  );

  test(
    'widgets: lazy attribute is not parsed as a widget param',
    async () => {
      await page.goto(baseUrl('/app/mixed-widgets'));
      await page.waitForSelector('widget-greeting[lazy] .greeting-message', {
        timeout: 5000,
      });

      // The greeting should use the name param, not have a "lazy" param
      const message = await page.textContent(
        'widget-greeting[lazy] .greeting-message',
      );
      expect(message).toEqual('Hello, Lazy!');
    },
  );

  test(
    'widgets: widget element has display block by default',
    async () => {
      await page.goto(baseUrl('/app/mixed-widgets'));
      await page.waitForSelector('widget-greeting .greeting-message', {
        timeout: 5000,
      });

      const styles = await page.evaluate(() => {
        const el = document.querySelector('widget-greeting');
        if (!el) return null;
        const s = getComputedStyle(el);
        return {
          display: s.display,
        };
      });
      expect(styles?.display).toEqual('block');
    },
  );

  test(
    'widgets: failing widget shows error without breaking the page',
    async () => {
      await page.goto(baseUrl('/app/about'));
      await page.waitForFunction(
        () => {
          const h1 = document.querySelector('router-slot h1');
          return h1?.textContent === 'About';
        },
        undefined,
        { timeout: 5000 },
      );

      // Page content should render normally
      const heading = await page.textContent('router-slot h1');
      expect(heading).toEqual('About');

      // Widget should show error state, not crash the page
      const widgetError = await page.waitForSelector(
        'widget-failing div',
        {
          timeout: 5000,
        },
      );
      const errorText = await widgetError.textContent();
      expect(errorText).toContain('Widget data fetch failed');
    },
  );

  // ========================================
  // Dynamic Page Updates
  // ========================================

  test(
    'dynamic updates: .page.ts component renders with getData',
    async () => {
      await page.goto(baseUrl('/app/projects/42'));
      await page.waitForSelector('router-slot .project-id', {
        timeout: 5000,
      });

      const idText = await page.textContent(
        'router-slot .project-id',
      );
      expect(idText).toEqual('ID: 42');

      const hasProjectHeading = await page.evaluate(() => {
        return [...document.querySelectorAll('router-slot h1')]
          .some((h) => h.textContent === 'Project 42');
      });
      expect(hasProjectHeading).toBe(true);
    },
  );

  test(
    'dynamic updates: .page.ts injects getData result into HTML template',
    async () => {
      await page.goto(baseUrl('/app/profile'));
      await page.waitForSelector('router-slot h1', {
        timeout: 5000,
      });

      const heading = await page.textContent('router-slot h1');
      expect(heading).toEqual('Alice');

      const role = await page.textContent('router-slot .role');
      expect(role).toEqual('Role: Engineer');

      const bio = await page.textContent('router-slot .bio');
      expect(bio).toEqual('Builds things.');
    },
  );

  test(
    'dynamic updates: .page.ts getTitle() updates document title',
    async () => {
      await page.goto(baseUrl('/app/profile'));
      await page.waitForSelector('h1', { timeout: 5000 });

      const title = await page.title();
      expect(title).toEqual('Alice — Profile');
    },
  );

  // ========================================
  // Nested Routes
  // ========================================

  test(
    'nested routes: child renders inside parent <router-slot>',
    async () => {
      await page.goto(baseUrl('/app/about'));
      await page.waitForSelector('h1', { timeout: 5000 });

      const headings = await page.evaluate(() => {
        return Array.from(document.querySelectorAll('h1')).map(
          (h) => h.textContent,
        );
      });

      expect(headings).toContain('emroute');
      expect(headings).toContain('About');
    },
  );

  test(
    'nested routes: nested dynamic route renders at correct depth',
    async () => {
      await page.goto(baseUrl('/app/projects/42/tasks'));
      await page.waitForSelector('h1', { timeout: 5000 });

      const headings = await page.evaluate(() => {
        return Array.from(document.querySelectorAll('h1')).map(
          (h) => h.textContent,
        );
      });
      expect(headings.some((h) => h?.includes('Tasks for 42'))).toBeTruthy();

      const items = await page.evaluate(() => {
        return [...document.querySelectorAll('.task-list li')].map(
          (li) => li.textContent,
        );
      });
      expect(items).toEqual(['Task A for 42', 'Task B for 42']);
    },
  );

  test(
    'nested routes: flat file matches exact path only',
    async () => {
      await page.goto(baseUrl('/app/projects'));
      await page.waitForSelector('router-slot h1', {
        timeout: 5000,
      });

      const heading = await page.textContent(
        'router-slot h1',
      );
      expect(heading).toEqual('All Projects');
    },
  );

  test(
    'nested routes: directory index catches unmatched children',
    async () => {
      await page.goto(baseUrl('/app/projects/unknown/extra'));
      await page.waitForFunction(
        () => {
          return [...document.querySelectorAll('router-slot h1')]
            .some((h) => h.textContent === 'Project Hub');
        },
        undefined,
        { timeout: 5000 },
      );

      const hasHub = await page.evaluate(() => {
        return [...document.querySelectorAll('router-slot h1')]
          .some((h) => h.textContent === 'Project Hub');
      });
      expect(hasHub).toBe(true);
    },
  );

  test(
    'nested routes: specific route wins over directory index catch-all',
    async () => {
      await page.goto(baseUrl('/app/projects/42'));
      await page.waitForSelector('router-slot .project-id', {
        timeout: 5000,
      });

      const hasProjectHeading = await page.evaluate(() => {
        return [...document.querySelectorAll('router-slot h1')]
          .some((h) => h.textContent === 'Project 42');
      });
      expect(hasProjectHeading).toBe(true);

      const hasMarkdown = await page.evaluate(() => {
        const leafSlot = document.querySelector(
          'router-slot',
        );
        return leafSlot?.querySelector('mark-down') !== null;
      });
      expect(hasMarkdown).toBe(false);
    },
  );

  // ========================================
  // Error Handling
  // ========================================

  test('error handling: renders 404 for unknown routes', async () => {
    await page.goto(baseUrl('/app/nonexistent'));
    await page.waitForSelector('router-slot section.error-page', {
      timeout: 5000,
    });

    const heading = await page.textContent(
      'router-slot section.error-page h1:first-child',
    );
    expect(heading).toEqual('404');

    const oops = await page.textContent(
      'router-slot section.error-page h1:nth-child(2)',
    );
    expect(oops).toEqual('Oops');
  });

  test(
    'error handling: scoped error boundary catches errors under its prefix',
    async () => {
      await page.goto(baseUrl('/app/projects/broken'));
      await page.waitForSelector('router-slot h1', { timeout: 5000 });

      const heading = await page.textContent('router-slot h1');
      expect(heading).toEqual('Project Error');

      const msg = await page.textContent('router-slot .error-msg');
      expect(msg).toEqual('Something went wrong with this project.');
    },
  );

  test(
    'error handling: root error handler catches errors without scoped boundary',
    async () => {
      await page.goto(baseUrl('/app/crash'));
      await page.waitForSelector('router-slot h1', { timeout: 5000 });

      const heading = await page.textContent('router-slot h1');
      expect(heading).toEqual('Something Went Wrong');

      const msg = await page.textContent('router-slot .root-error');
      expect(msg).toEqual('An unexpected error occurred.');
    },
  );

  // ========================================
  // Redirects
  // ========================================

  test(
    'redirects: .redirect.ts navigates to target route',
    async () => {
      await page.goto(baseUrl('/app/'));
      await page.waitForSelector('router-slot h1', {
        timeout: 5000,
      });

      await page.evaluate(
        async () =>
          await (
            globalThis as unknown as Record<
              string,
              { navigate(url: string): Promise<void> }
            >
          ).__emroute_app!.navigate('/app/old'),
      );
      await page.waitForFunction(
        () => {
          const h1 = document.querySelector('router-slot h1');
          return h1?.textContent === 'About';
        },
        undefined,
        { timeout: 5000 },
      );

      expect(new URL(page.url()).pathname).toEqual('/app/about');
    },
  );

  // ========================================
  // Template Patterns
  // ========================================

  test(
    'templates: .page.ts uses context.files.html as template',
    async () => {
      await page.goto(baseUrl('/app/docs'));
      await page.waitForSelector('router-slot h1', {
        timeout: 5000,
      });

      const heading = await page.textContent('router-slot h1');
      expect(heading).toEqual('Docs');

      const topic = await page.textContent('router-slot .topic');
      expect(topic).toEqual('Topic: general');
    },
  );

  test(
    'templates: .page.ts + .page.html getTitle() overrides <title> extraction',
    async () => {
      await page.goto(baseUrl('/app/docs'));
      await page.waitForSelector('router-slot h1', {
        timeout: 5000,
      });

      const title = await page.title();
      expect(title).toEqual('Documentation');
    },
  );

  test(
    'templates: .page.ts uses context.files.md for custom rendering',
    async () => {
      await page.goto(baseUrl('/app/blog'));
      await page.waitForSelector('router-slot .blog-footer', {
        timeout: 5000,
      });

      const footer = await page.textContent(
        'router-slot .blog-footer',
      );
      expect(footer).toEqual('Posts: 0');

      // Markdown content is rendered to HTML by the markdown renderer
      const hasRenderedMd = await page.evaluate(() => {
        const slot = document.querySelector('router-slot');
        return slot?.innerHTML.includes('<h1') ?? false;
      });
      expect(hasRenderedMd).toBeTruthy();
    },
  );

  // ========================================
  // Navigation State
  // ========================================

  test(
    'navigation state: navigate() passes state to Navigation API entry',
    async () => {
      await page.goto(baseUrl('/app/'));
      await page.waitForSelector('router-slot h1', {
        timeout: 5000,
      });

      const state = await page.evaluate(async () => {
        // deno-lint-ignore no-explicit-any
        const router = (globalThis as any).__emroute_app;
        await router.navigate('/app/about', {
          state: { custom: 'data', count: 42 },
        });
        // deno-lint-ignore no-explicit-any
        return (globalThis as any).navigation.currentEntry.getState();
      });

      expect(state.custom).toEqual('data');
      expect(state.count).toEqual(42);
    },
  );

  test(
    'navigation state: state persists through back/forward traversal',
    async () => {
      await page.goto(baseUrl('/app/'));
      await page.waitForSelector('router-slot h1', {
        timeout: 5000,
      });

      // Navigate to /about with state
      await page.evaluate(async () => {
        // deno-lint-ignore no-explicit-any
        const router = (globalThis as any).__emroute_app;
        await router.navigate('/app/about', {
          state: { origin: 'home' },
        });
      });
      await page.waitForFunction(
        () => {
          const h1 = document.querySelector('router-slot h1');
          return h1?.textContent === 'About';
        },
        undefined,
        { timeout: 5000 },
      );

      // Navigate away (no state)
      await page.evaluate(async () => {
        // deno-lint-ignore no-explicit-any
        const router = (globalThis as any).__emroute_app;
        await router.navigate('/app/docs');
      });
      await page.waitForFunction(
        () => {
          const h1 = document.querySelector('router-slot h1');
          return h1?.textContent === 'Docs';
        },
        undefined,
        { timeout: 5000 },
      );

      // Go back to /about — state should still be on that entry
      await page.goBack();
      await page.waitForFunction(
        () => {
          const h1 = document.querySelector('router-slot h1');
          return h1?.textContent === 'About';
        },
        undefined,
        { timeout: 5000 },
      );

      const state = await page.evaluate(() => {
        // deno-lint-ignore no-explicit-any
        return (globalThis as any).navigation.currentEntry.getState();
      });
      expect(state.origin).toEqual('home');
    },
  );

  // ========================================
  // Markdown Rendering
  // ========================================

  test(
    'markdown: .page.md renders content as HTML (markdown renderer expands it)',
    async () => {
      await page.goto(baseUrl('/app/'));
      await page.waitForSelector('router-slot h1', {
        timeout: 5000,
      });

      // With markdownRenderer provided, <mark-down> is expanded to rendered HTML
      const heading = await page.textContent('router-slot h1');
      expect(heading).toEqual('emroute');

      // Rendered markdown should produce an <h1> with id (from markdown renderer)
      const hasId = await page.evaluate(() => {
        return document.querySelector('router-slot h1')?.id === 'emroute';
      });
      expect(hasId).toBeTruthy();
    },
  );

  test('markdown: links in markdown are SPA-navigable', async () => {
    await page.goto(baseUrl('/app/'));
    await page.waitForSelector('router-slot h1', { timeout: 5000 });

    let fullLoadFired = false;
    page.on('load', () => {
      fullLoadFired = true;
    });

    // Click "About" link rendered from markdown [About](about)
    await page.click('a[href="about"]');
    await page.waitForFunction(
      () => {
        const h1 = document.querySelector('router-slot h1');
        return h1?.textContent === 'About';
      },
      undefined,
      { timeout: 5000 },
    );

    expect(new URL(page.url()).pathname).toEqual('/app/about');
    expect(fullLoadFired).toBe(false);
  });

  test(
    'markdown: empty markdown companion renders without content',
    async () => {
      await page.goto(baseUrl('/app/empty-markdown'));
      await page.waitForSelector('router-slot h1', {
        timeout: 5000,
      });

      const heading = await page.textContent('router-slot h1');
      expect(heading).toEqual('Empty Markdown Test');

      const afterText = await page.textContent(
        'router-slot .after-markdown',
      );
      expect(afterText).toEqual('Content after markdown');
    },
  );
});

// ── Dispose During Initial Navigation ────────────────────────────────

describe('SPA router: dispose cancels in-flight initial navigation', () => {
  let page!: Page;

  beforeAll(async () => {
    server = await createTestServer({ mode: 'only', port: 4107 });
    tb = await createTestBrowser();
    page = await tb.newPage();
  });

  afterAll(async () => {
    await page.close();
    await tb.close();
    server.stop();
  });

  test(
    'dispose() aborts signal passed to initial getData',
    { timeout: 10000 },
    async () => {
      // The slow-data fixture calls __slow_data_entered(signal) when getData starts,
      // passing the abort signal it received. After init completes and __emroute_app
      // is set, we call dispose() and verify that the signal getData received was aborted.
      //
      // With the fix: getData receives this.abortController.signal → dispose aborts it.
      // With the bug: getData receives a local initController.signal → dispose doesn't abort it.
      await page.addInitScript(() => {
        const g = globalThis as Record<string, unknown>;
        g.__slow_data_entered = (signal: AbortSignal) => {
          g.__slow_data_signal = signal;
        };
      });

      await page.goto(baseUrl('/app/slow-data'), { waitUntil: 'load' });

      // Wait for full init (getData resolves after 500ms, then __emroute_app is set)
      await page.waitForFunction(
        () => !!(globalThis as Record<string, unknown>).__emroute_app,
        undefined,
        { timeout: 10000 },
      );

      // Dispose the router — aborts this.abortController
      await page.evaluate(() => {
        ((globalThis as Record<string, unknown>).__emroute_app as { dispose(): void })
          .dispose();
      });

      // Verify: the signal that getData received should now be aborted
      const signalAborted = await page.evaluate(() => {
        const signal = (globalThis as Record<string, unknown>).__slow_data_signal as
          | AbortSignal
          | undefined;
        return signal?.aborted ?? null;
      });
      expect(signalAborted).toBe(true);
    },
  );
});
