// jsdom has no scrollIntoView. A closing Radix dialog returns focus on a
// timer, and the table it lands in then scrolls the control into view. That
// can happen after a test's last line, so the stub must outlive each test.
if (typeof Element !== 'undefined')
  Element.prototype.scrollIntoView = () => undefined
