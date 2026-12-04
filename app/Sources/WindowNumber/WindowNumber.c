#include "WindowNumber.h"

extern AXError _AXUIElementGetWindow(AXUIElementRef element, CGWindowID *number);

AXError WindowNumberOf(AXUIElementRef element, CGWindowID *number) {
  return _AXUIElementGetWindow(element, number);
}
