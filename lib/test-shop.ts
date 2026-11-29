// Test shops: a dealer that exists only so the live site can be checked
// (supabase/add-test-shops.sql). Words and small checks shared by the dealer
// page, the admin page and the tests.

/** Shown on every dealer screen of a test shop. */
export const TEST_SHOP_NOTICE = "This is a test shop. Nothing sold or counted here is real.";
/** The tag next to a test shop's name in admin. */
export const TEST_SHOP_TAG = "Test shop";
export const TEST_SHOP_ADMIN_HINT = "Used to check the live site. It can't take real orders or have a live store.";

/** True for a dealer row marked as a test shop. Before the database change has run, no dealer is. */
export function isTestShop(row: Record<string, unknown> | null | undefined): boolean {
  return !!row && row.is_test === true;
}

/** Plain words for the database's refusals about test shops; null for anything else. */
export function testShopProblem(message: string): string | null {
  if (/test shop cannot take real orders/.test(message)) return "A test shop can't take real orders.";
  if (/test shop cannot have a live store/.test(message)) return "A test shop can't have a live store.";
  if (/Backroad Iron cannot be a test shop/.test(message)) return "Backroad Iron can't be a test shop.";
  return null;
}
