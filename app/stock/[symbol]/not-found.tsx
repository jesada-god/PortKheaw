import Link from 'next/link';

export default function StockNotFound() {
  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center p-6 text-center" data-testid="stock-not-found">
      <h1 className="text-2xl font-bold text-[var(--text)]">ไม่พบหุ้นชื่อนี้</h1>
      <p className="mt-3 text-[var(--text-secondary)]">ลองตรวจตัวสะกดของชื่อย่อ หรือค้นหาจากชื่อบริษัท</p>
      <Link href="/search" className="mt-6 inline-flex min-h-11 items-center rounded-lg bg-[#D4FF00] px-5 text-sm font-semibold text-black">ค้นหาหุ้น</Link>
    </div>
  );
}
