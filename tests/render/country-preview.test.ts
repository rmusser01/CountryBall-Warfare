import { describe, expect, it } from 'vitest';
import { createCountryPreview } from '../../src/render/CountryPreview';

describe('createCountryPreview', () => {
  it('returns null with no document', () => {
    expect(typeof document).toBe('undefined');
    expect(createCountryPreview()).toBeNull();
  });
});
