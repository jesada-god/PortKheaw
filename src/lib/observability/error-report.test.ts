import { describe, expect, it } from 'vitest';
import { buildErrorReport, scrubPath, scrubText } from './error-report';

describe('error reports carry nothing that identifies the reader', () => {
  it('drops the query string and fragment from a path', () => {
    expect(scrubPath('/portfolio?portfolio=abc&token=x#top')).toBe('/portfolio');
    expect(scrubPath('https://evil.example/x?y=1')).toBe('/x');
    expect(scrubPath('not a path')).toBeNull();
  });

  it('masks e-mails and tokens and cuts long messages', () => {
    expect(scrubText('failed for someone@example.com with Bearer abc.def', 300)).toBe('failed for [email] with [token]');
    expect(scrubText('x'.repeat(1_000), 300)).toHaveLength(300);
  });

  it('rebuilds the payload from known fields only', () => {
    const report = buildErrorReport({ event: 'client_render_error', message: 'boom', path: '/a?b=c', digest: 'd1' });
    expect(Object.keys(report).sort()).toEqual(['build', 'digest', 'event', 'message', 'method', 'path', 'routeType', 'stack']);
    expect(report).toMatchObject({ message: 'boom', path: '/a', digest: 'd1' });
  });
});
