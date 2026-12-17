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
    <div role="note" className="ws-glass-info rounded-2xl p-4 text-sm text-[#132A23]">
      <div className="flex items-start gap-3">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#0D5E4A]" aria-hidden="true" />
        <div className="space-y-1">
          <p className="font-semibold text-[#132A23]">{title}</p>
          <p className="leading-relaxed text-[#36554E]">{description}</p>
          <p className="font-mono text-xs text-[#264740]">
            Pending backend endpoint: {missingContract}
          </p>
        </div>
      </div>
    </div>
  );
}
