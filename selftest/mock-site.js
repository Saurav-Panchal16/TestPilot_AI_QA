// A tiny SauceDemo-like shop for offline self-tests. problem_user has a broken Last Name field.
import http from 'node:http';

const layout = (title, body) => `<!DOCTYPE html><html><head><title>${title}</title>
<style>body{font-family:sans-serif;margin:40px} input,button,select{display:block;margin:6px 0;padding:6px} .error{color:#c00}</style>
<script>
const S = { get u(){return localStorage.u}, get cart(){return JSON.parse(localStorage.cart||'[]')}, set cart(v){localStorage.cart=JSON.stringify(v)} };
function badge(){ const b=document.querySelector('[data-test=shopping-cart-badge]'); if(b){ b.textContent=S.cart.length||''; b.style.display=S.cart.length?'inline':'none'; } }
</script></head>
<body><h2>Swag Shop (mock)</h2>${body}</body></html>`;

const pages = {
  '/': layout('Login', `
    <div>Accepted usernames: standard_user, locked_out_user, problem_user. Password: secret_sauce</div>
    <input data-test="username" placeholder="Username"><input data-test="password" type="password" placeholder="Password">
    <button data-test="login-button">Login</button><div data-test="error" class="error"></div>
    <script>
      document.querySelector('[data-test=login-button]').onclick = () => {
        const u = document.querySelector('[data-test=username]').value, p = document.querySelector('[data-test=password]').value;
        const err = document.querySelector('[data-test=error]');
        if (u === 'locked_out_user') return err.textContent = 'Epic sadface: Sorry, this user has been locked out.';
        if (!['standard_user','problem_user'].includes(u) || p !== 'secret_sauce') return err.textContent = 'Epic sadface: Username and password do not match any user in this service';
        localStorage.u = u; localStorage.cart='[]'; location.href = '/inventory.html';
      };
    </script>`),
  '/inventory.html': layout('Products', `
    <a href="/cart.html" data-test="shopping-cart-link">Cart <span data-test="shopping-cart-badge"></span></a>
    <h3>Products</h3>
    <div><b data-test="item-name">Sauce Labs Backpack</b> $29.99 <button data-test="add-to-cart-backpack">Add to cart</button></div>
    <div><b data-test="item-name">Sauce Labs Bike Light</b> $9.99 <button data-test="add-to-cart-bike-light">Add to cart</button></div>
    <script>
      document.querySelectorAll('button[data-test^=add-to-cart]').forEach(b => b.onclick = () => { S.cart = [...S.cart, b.dataset.test]; b.textContent='Remove'; badge(); });
      badge();
    </script>`),
  '/cart.html': layout('Cart', `<h3>Your Cart</h3><div id="items"></div><button data-test="checkout">Checkout</button>
    <script>document.getElementById('items').textContent = S.cart.join(', ');
    document.querySelector('[data-test=checkout]').onclick = () => location.href = '/checkout-step-one.html';</script>`),
  '/checkout-step-one.html': layout('Checkout', `<h3>Checkout: Your Information</h3>
    <input data-test="firstName" placeholder="First Name"><input data-test="lastName" placeholder="Last Name"><input data-test="postalCode" placeholder="Zip/Postal Code">
    <button data-test="continue">Continue</button><div data-test="error" class="error"></div>
    <script>
      if (S.u === 'problem_user') { const l=document.querySelector('[data-test=lastName]'); l.addEventListener('input', () => { l.value=''; }); }
      document.querySelector('[data-test=continue]').onclick = () => {
        const v = (k) => document.querySelector('[data-test='+k+']').value.trim();
        if (!v('firstName')) return document.querySelector('[data-test=error]').textContent = 'Error: First Name is required';
        if (!v('lastName')) return document.querySelector('[data-test=error]').textContent = 'Error: Last Name is required';
        if (!v('postalCode')) return document.querySelector('[data-test=error]').textContent = 'Error: Postal Code is required';
        location.href = '/checkout-step-two.html';
      };
    </script>`),
  '/checkout-step-two.html': layout('Overview', `<h3>Checkout: Overview</h3><div data-test="total">Total: $32.39</div><button data-test="finish">Finish</button>
    <script>document.querySelector('[data-test=finish]').onclick = () => location.href = '/checkout-complete.html';</script>`),
  '/checkout-complete.html': layout('Complete', `<h3 data-test="complete-header">Thank you for your order!</h3>`),
};

export function startMockSite() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const p = pages[new URL(req.url, 'http://x').pathname];
      if (!p) { res.writeHead(404); return res.end('nope'); }
      res.writeHead(200, { 'Content-Type': 'text/html' }).end(p);
    });
    server.listen(0, () => resolve({ server, url: `http://localhost:${server.address().port}/` }));
  });
}
