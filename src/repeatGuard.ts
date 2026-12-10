/**
 * キーを押し続けたときのリピートで、同じ操作が続けて実行されないようにする。
 *
 * macOS・Linux ではショートカットをメニューが処理するので、届いた操作が
 * キーリピートかどうかが分からない。そこで、前回の操作から interval ミリ秒以内に
 * 届いた操作を無視する。無視した操作の時刻も記録するので、押し続けている間は
 * ずっと無視され、キーを離してから interval ミリ秒たてば、また受け付ける。
 */
export const createRepeatGuard = (interval: number) => {
  let last = Number.NEGATIVE_INFINITY;

  return (now = Date.now()) => {
    const accepted = now - last >= interval;
    last = now;
    return accepted;
  };
};

/** キーリピートとみなす間隔（多くの環境で、リピートが始まるまでの時間より長い） */
export const REPEAT_GUARD_INTERVAL = 600;
