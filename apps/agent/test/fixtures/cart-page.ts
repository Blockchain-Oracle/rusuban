/**
 * automationexercise.com's cart page as Playwright's AI snapshot gave it on 30 Nov 2026 (the menu
 * shortened). The table has a "Total" column and no grand total, and each row spells its cells
 * over many lines, so the first amount sits 14 lines under the "Total" heading. Every load hands
 * out new `[ref=…]` handles (`load` sets their prefix) and the site swaps the advert link in its
 * footer (`advert`). `sign: ''` writes the amounts bare ("500"), which code can't read as money.
 */

const item = (f: string, n: number, id: number, name: string, kind: string, price: string) =>
  [
    `        - row [ref=${f}${n}]:`,
    `          - cell [ref=${f}${n + 1}]:`,
    `            - link [ref=${f}${n + 2}] [cursor=pointer]:`,
    `              - /url: ""`,
    `              - img "Product Image" [ref=${f}${n + 3}]`,
    `          - cell [ref=${f}${n + 4}]:`,
    `            - heading [level=4] [ref=${f}${n + 5}]:`,
    `              - link "${name}" [ref=${f}${n + 6}] [cursor=pointer]:`,
    `                - /url: /product_details/${id}`,
    `            - paragraph [ref=${f}${n + 7}]: ${kind}`,
    `          - cell [ref=${f}${n + 8}]:`,
    `            - paragraph [ref=${f}${n + 9}]: ${price}`,
    `          - cell [ref=${f}${n + 10}]:`,
    `            - button "1" [ref=${f}${n + 11}] [cursor=pointer]`,
    `          - cell [ref=${f}${n + 12}]:`,
    `            - paragraph [ref=${f}${n + 13}]: ${price}`,
    `          - cell "" [ref=${f}${n + 14}]`,
  ].join('\n');

export function cartPage(
  o: { load?: number; second?: boolean; advert?: string; sign?: string } = {},
): string {
  const f = `f${o.load ?? 11}e`;
  const price = (n: number) => `${o.sign ?? 'Rs. '}${n}`;
  return [
    `- generic [active] [ref=${f}1]:`,
    `  - banner [ref=${f}2]:`,
    `    - list [ref=${f}12]:`,
    `      - listitem [ref=${f}19]:`,
    `        - link " Cart" [ref=${f}20] [cursor=pointer]:`,
    `          - /url: /view_cart`,
    `  - generic [ref=${f}38]:`,
    `    - list [ref=${f}40]:`,
    `      - listitem [ref=${f}43]: Shopping Cart`,
    `    - generic [ref=${f}44]: Proceed To Checkout`,
    `    - table [ref=${f}50]:`,
    `      - rowgroup [ref=${f}51]:`,
    `        - row [ref=${f}52]:`,
    `          - cell "Item" [ref=${f}53]`,
    `          - cell "Description" [ref=${f}54]`,
    `          - cell "Price" [ref=${f}55]`,
    `          - cell "Quantity" [ref=${f}56]`,
    `          - cell "Total" [ref=${f}57]`,
    `          - cell [ref=${f}58]`,
    `      - rowgroup [ref=${f}59]:`,
    item(f, 60, 1, 'Blue Top', 'Women > Tops', price(500)),
    ...(o.second ? [item(f, 77, 2, 'Men Tshirt', 'Men > Tshirts', price(400))] : []),
    `  - contentinfo [ref=${f}94]:`,
    `    - paragraph [ref=${f}109]:`,
    `      - text: Copyright © 2021 All rights reserved`,
    `      - link "${o.advert ?? 'File a Trademark'}" [cursor=pointer]`,
  ].join('\n');
}
