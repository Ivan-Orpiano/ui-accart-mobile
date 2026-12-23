import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validate, forms } from '../src/features/auth/form.ts'
import { prepareCheckout } from '../src/features/checkout/checkout.ts'
import { ApiError } from '../src/api/errors.ts'

const delivery = {
  name: '  Ana Cruz  ',
  phone: '+639171234567',
  line1: '1 Main Street',
  line2: ' ',
  city: 'Manila',
  province: 'Metro Manila',
  postalCode: '1000',
  country: 'ph',
}

test('Checkout applies address rules, strips local prices and leaves drafts intact', () => {
  const source = [
    { productId: 'SKU-1', quantity: 2, lineTotal: 599.9, product: { name: 'Cotton shirt' } },
  ]
  const { payload } = prepareCheckout(delivery, source)
  const { line2, ...address } = delivery
  assert.deepEqual(payload, {
    shippingAddress: { ...address, name: 'Ana Cruz', country: 'PH' },
    items: [{ productId: 'SKU-1', quantity: 2 }],
    paymentMethod: 'COD',
    currency: 'PHP',
  })
  assert.equal(delivery.country, 'ph')
  assert.equal(source[0].lineTotal, 599.9)
})

test('Invalid addresses and item counts block checkout', () => {
  const line = { productId: 'SKU-2', quantity: 1 }
  const invalid = prepareCheckout({ ...delivery, city: ' ', country: 'PHL' }, [line])
  assert.deepEqual(Object.keys(invalid.errors).sort(), ['city', 'country'])
  assert.equal(invalid.payload, undefined)
  for (const quantity of [-1, 0, 1.5, 1001]) {
    assert.ok(prepareCheckout(delivery, [{ ...line, quantity }]).message)
  }
  assert.ok(prepareCheckout(delivery, []).message)
  assert.ok(prepareCheckout(delivery, Array(101).fill(line)).message)
  assert.ok(prepareCheckout(delivery, [{ ...line, quantity: 1000 }]).payload)
})

test('API field errors use the same address names as local validation', () => {
  const problem = new ApiError(400, {
    details: [{ field: 'shippingAddress.city', message: 'City required.' }],
  })
  assert.deepEqual(problem.fields, { city: 'City required.' })
  assert.equal(new ApiError(429, {}, 90).wait, 90)
})

test('Authentication uses the selected form and accepts optional authenticator codes', () => {
  const [, ...login] = forms.login
  const values = { email: 'ana@example.test', password: 'ValidPass123' }
  assert.deepEqual(validate(login, values), {})
  assert.ok(validate(login, { ...values, code: 'abc' }).code)
  assert.deepEqual(validate(login, { ...values, code: '123456' }), {})
  const [, ...change] = forms.password
  assert.deepEqual(
    Object.keys(
      validate(change, {
        currentPassword: values.password,
        newPassword: values.password,
        confirmPassword: 'wrong',
      }),
    ).sort(),
    ['confirmPassword', 'newPassword'],
  )
})
