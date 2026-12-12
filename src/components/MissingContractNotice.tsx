import { Info } from 'lucide-react';

interface MissingContractNoticeProps {
  title: string;
  missingContract: string;
  description: string;
}

export function MissingContractNotice({
  title,
  missingContract,
  description,
}: MissingContractNoticeProps) {
  return (
    <div
      role="note"
      className="ws-surface-subtle rounded-xl p-4 text-sm text-[#2F3F34]"
    >
      <div className="flex items-start gap-3">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#4E6747]" aria-hidden="true" />
        <div className="space-y-1">
          <p className="font-medium text-[#17241B]">{title}</p>
          <p className="leading-relaxed text-[#4C5B50]">{description}</p>
          <p className="font-mono text-xs text-[#3C4E41]">
            Missing backend contract: {missingContract}
          </p>
        </div>
      </div>
    </div>
  );
}
