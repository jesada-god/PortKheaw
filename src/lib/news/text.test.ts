import { describe, expect, it } from 'vitest';
import { htmlToText, newsContentHash, sourceDepthOf } from './text';

describe('htmlToText', () => {
  it('keeps paragraphs, list items and entities as text', () => {
    expect(htmlToText('<h2>Results</h2><p>Revenue rose&nbsp;8% to &#36;5&nbsp;billion.</p><ul><li>One</li><li>Two</li></ul>'))
      .toBe('Results\n\nRevenue rose 8% to $5 billion.\n\n- One\n\n- Two'.replace('- One\n\n', '- One\n'));
  });
  it('drops scripts, styles, comments and iframes with their contents', () => {
    expect(htmlToText('A<script>x()</script><style>p{}</style><!-- c --><iframe src="x">y</iframe>B').replace(/\s+/g, '')).toBe('AB');
    expect(htmlToText('A<script>never closed')).toBe('A');
  });
  it('separates table cells and leaves a bare less-than sign alone', () => {
    expect(htmlToText('<table><tr><td>EPS</td><td>1.05</td></tr></table>')).toBe('EPS 1.05');
    expect(htmlToText('margin < 5% and > 2%')).toBe('margin < 5% and > 2%');
  });
  it('hashes text, so markup changes alone are not a change', () => {
    expect(newsContentHash('T', htmlToText('<p class="a">Same</p>'))).toBe(newsContentHash('T', htmlToText('<div>Same</div>')));
  });
});

it('decides the depth from the text', () => {
  const body = 'A full sentence of the story. '.repeat(20);
  expect(sourceDepthOf('T', body)).toBe('full');
  expect(sourceDepthOf('T', '')).toBe('limited');
  expect(sourceDepthOf('T', 'Short teaser.')).toBe('limited');
  expect(sourceDepthOf('T', `${body}…`)).toBe('limited');
});
