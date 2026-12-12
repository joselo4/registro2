import DessertPreview from './DessertPreview';
import ProductPhoto from './ProductPhoto';

export default function CartItemPreview({ item, literConfig }) {
  if (item.type === 'custom') {
    return <div className="cart-product-preview"><DessertPreview compact base={item.base} scoops={item.scoops || []} toppings={item.toppings || []} syrup={item.syrup || null} /></div>;
  }
  const product = item.type === 'liter' && !item.image ? { ...item, image: literConfig?.image } : item;
  return <div className="cart-product-preview cart-product-preview-art"><ProductPhoto kind={item.type} item={product} /></div>;
}
