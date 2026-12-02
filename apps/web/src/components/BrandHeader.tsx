import Image from "next/image";

export default function BrandHeader({ subtitle }: { subtitle: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span className="relative block size-10 shrink-0 overflow-hidden rounded-lg bg-black">
        {/* Frame the house mark from the original artwork at header size. */}
        <Image
          src="/home-digital-logo.png"
          unoptimized
          alt=""
          width={86}
          height={86}
          loading="eager"
          className="absolute left-[-55%] top-[-32%] h-auto w-[213%] max-w-none"
        />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-bold tracking-wide text-white">HOME DIGITAL</span>
        <span className="block text-xs text-slate-400">{subtitle}</span>
      </span>
    </div>
  );
}
