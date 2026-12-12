import { format } from 'date-fns';
import Image from 'next/image';

interface VisitorBadgeProps {
  schoolName?: string;
  visitorName: string;
  hostName: string;
  purpose: string;
  badgeNo: string;
  checkInAt: string;
  photoUrl?: string | null;
}

export function VisitorBadge({
  schoolName = 'SchoolRadar',
  visitorName,
  hostName,
  purpose,
  badgeNo,
  checkInAt,
  photoUrl,
}: VisitorBadgeProps) {
  return (
    <div className="hidden print:block w-[3in] h-[4in] border-2 border-black p-4 m-auto bg-white font-sans text-black relative">
      <div className="text-center font-bold text-lg mb-2 border-b-2 border-black pb-2">{schoolName}</div>
      <div className="text-center text-sm font-semibold uppercase tracking-widest mb-4">Visitor Pass</div>
      
      <div className="flex justify-center mb-4">
        {photoUrl ? (
          <div className="size-32 rounded-lg overflow-hidden border border-gray-300">
            <Image src={photoUrl} alt="Visitor Photo" width={128} height={128} className="size-full object-cover" unoptimized />
          </div>
        ) : (
          <div className="size-32 rounded-lg border-2 border-dashed border-gray-300 flex items-center justify-center bg-gray-50 text-gray-400 text-xs text-center p-2">
            No Photo Available
          </div>
        )}
      </div>

      <div className="space-y-2 text-sm">
        <div className="grid grid-cols-[80px_1fr] items-baseline">
          <span className="font-bold text-xs text-gray-500 uppercase">Name</span>
          <span className="font-bold text-base">{visitorName}</span>
        </div>
        <div className="grid grid-cols-[80px_1fr] items-baseline">
          <span className="font-bold text-xs text-gray-500 uppercase">Host</span>
          <span className="truncate">{hostName}</span>
        </div>
        <div className="grid grid-cols-[80px_1fr] items-baseline">
          <span className="font-bold text-xs text-gray-500 uppercase">Purpose</span>
          <span className="truncate">{purpose}</span>
        </div>
        <div className="grid grid-cols-[80px_1fr] items-baseline">
          <span className="font-bold text-xs text-gray-500 uppercase">Check-in</span>
          <span>{format(new Date(checkInAt), 'dd MMM yyyy, h:mm a')}</span>
        </div>
      </div>

      <div className="absolute bottom-4 left-0 w-full text-center">
        <div className="text-sm font-bold tracking-widest">{badgeNo}</div>
        <div className="text-[10px] text-gray-500 mt-1">Please wear this badge at all times</div>
      </div>
    </div>
  );
}
