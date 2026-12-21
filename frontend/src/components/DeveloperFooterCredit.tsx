import { DEVELOPER_CREDIT } from '../utils/developerCredit';

export function DeveloperFooterCredit() {
  return (
    <div
      data-testid="developer-footer-credit"
      className="mt-1.5 text-[11px] leading-relaxed text-[#8E8477]"
    >
      <span>
        {DEVELOPER_CREDIT.role} <strong className="font-semibold text-[#C8BEB0]">{DEVELOPER_CREDIT.name}</strong>
        {' · '}
        {DEVELOPER_CREDIT.contactLabel}{' '}
      </span>
      <a
        href={DEVELOPER_CREDIT.telegramUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="font-semibold text-[#E5A93C] hover:underline"
      >
        {DEVELOPER_CREDIT.telegramHandle}
      </a>
      <span> {DEVELOPER_CREDIT.messengerLabel}</span>
    </div>
  );
}
