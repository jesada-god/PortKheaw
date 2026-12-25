import type { AuditFeedRow } from '@/src/lib/admin/admin-repository';
import { maskAccountRef } from '@/src/lib/admin/masking';
import { actionText, targetText } from '@/src/lib/ops/audit-text';

const DATE_FORMAT = new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' });

/** What operators did, newest first. Account references are masked here, always. */
export function AuditFeed({ rows }: { rows: readonly AuditFeedRow[] }) {
  return (
    <ul>
      {rows.map((row, index) => (
        <li key={`${row.source}-${row.created_at}-${index}`} className="ops-item">
          <span className="min-w-0">{actionText(row.action)}<small>{targetText(row.target_type)}{row.target_ref ? ` · ${maskAccountRef(row.target_ref)}` : ''}</small></span>
          <time dateTime={row.created_at}>{DATE_FORMAT.format(new Date(row.created_at))}</time>
        </li>
      ))}
    </ul>
  );
}
