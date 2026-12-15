// Rock emails' {ROCK_IMAGE} / {ROCK_IMAGES}: the rock's catalog photo, or
// nothing when the rock has none, instead of a broken image (Site Health
// fixes #1, data/ai-build-docs/site-health-fixes/). The seed media has
// catalog photos for rocks 101-104 only (helpers/media.mjs).
import { describe, it, expect } from 'vitest';
import { require } from '../helpers/server.mjs';

const { buildTemplateValues } = require('../../src/utils/emailTemplates');

const NO_PHOTO = 9876;

describe('rock photo in emails', () => {
  it('shows the catalog photo of a rock that has one', () => {
    const { ROCK_IMAGE } = buildTemplateValues('response-email', { ROCK_NUMBER: 101 });
    expect(ROCK_IMAGE).toContain('<img src="https://aidensrocks.com/media/catalog/101/a.webp"');
  });

  it('leaves the photo out for a rock without one', () => {
    const values = buildTemplateValues('response-email', { ROCK_NUMBER: NO_PHOTO });
    expect(values.ROCK_IMAGE).toBe('');
    // The rest of the rock's values are still filled in.
    expect(values.ROCK_NUMBER).toBe(NO_PHOTO);
    expect(values.ROCK_JOURNEY_LINK).toContain(String(NO_PHOTO));
  });

  it('a several-rock email shows only the rocks that have a photo', () => {
    const { ROCK_IMAGES, ROCK_NUMBERS } = buildTemplateValues('response-email-multi', {
      ROCK_NUMBERS: `101, ${NO_PHOTO}, 102`,
    });
    expect(ROCK_NUMBERS).toBe(`101, ${NO_PHOTO}, 102`);
    expect(ROCK_IMAGES.match(/<img /g)).toHaveLength(2);
    expect(ROCK_IMAGES).toContain('/media/catalog/101/a.webp');
    expect(ROCK_IMAGES).toContain('/media/catalog/102/a.webp');
    expect(ROCK_IMAGES).not.toContain(`/catalog/${NO_PHOTO}/`);
  });
});
