import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const html = readFileSync('index.html', 'utf8');
const meta = (name: string) => html.match(new RegExp(`(?:property|name)="${name}" content="([^"]+)"`))?.[1];

describe('page tab icon and link preview', () => {
  it('has a tab icon that exists', () => {
    const href = html.match(/<link rel="icon"[^>]*href="\/([^"]+)"/)?.[1];
    expect(href).toBeTruthy();
    expect(existsSync(`public/${href}`)).toBe(true);
  });

  it('gives a shared link a title, a text and a picture that exists', () => {
    expect(meta('og:title')).toBeTruthy();
    expect(meta('og:description')).toBeTruthy();
    expect(meta('twitter:card')).toBe('summary_large_image');
    // Chat apps fetch the picture with no page context, so it must be a full address.
    const image = meta('og:image') ?? '';
    expect(image).toMatch(/^https:\/\/rmusser\.net\/game\/polandball\//);
    expect(existsSync(`public/${image.split('/').pop()}`)).toBe(true);
  });
});
