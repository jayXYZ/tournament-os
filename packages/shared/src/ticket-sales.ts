// Whether a ticket type can be bought at `now`. `salesOpen` says whether its
// convention is selling badges at all, and `saleEndDate` is the sale's real
// end, defaults included. The ticket queries return these instead of a verdict
// so that passing time changes the answer without another read. The server
// makes the same comparison against its own clock when someone buys.
export function isOnSale(
  {
    salesOpen,
    saleStartDate,
    saleEndDate,
  }: {
    salesOpen: boolean;
    saleStartDate?: number | null;
    saleEndDate: number;
  },
  now: number,
) {
  return salesOpen && now >= (saleStartDate ?? -Infinity) && now <= saleEndDate;
}
