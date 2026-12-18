import { paymentIntent } from "@/lib/checkout-browser";

export function redirectSystemPath({
  path,
  initial,
}: {
  path: string;
  initial: boolean;
}) {
  return paymentIntent(path, initial);
}
