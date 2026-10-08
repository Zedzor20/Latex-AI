def cart_total(items):
    total = 0
    for item in items:
        total += item["price"] * item["qty"]
    return total

def checkout(items):
    # BUG: subtotal/discount handling
    subtotal = cart_total(items)
    discount = subtotal * DISCOUNT_RATE
    return subtotal - discount
