/**
 * A swipe that ends on a row must not also count as a tap on it (opening the item it just
 * cleared). Rows note when a swipe starts; a press right after one is ignored.
 */
let lastSwipe = 0;
export const swipeStarted = () => {
  lastSwipe = Date.now();
};
export const justSwiped = () => Date.now() - lastSwipe < 700;
