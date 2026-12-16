import { createContext, use, useCallback, useEffect, useState, type ReactNode } from 'react';
import type {
  AddonItem,
  CartDrinkLine,
  CartShawarmaLine,
  DrinkItem,
  FulfillmentMethod,
  ReadyTimeMinutes,
  ShawarmaItem,
  SubmittedOrder,
} from '../types/menu';
import {
  buildCartItemKey,
  calculateCartSummary,
  formatPhoneDisplay,
  type CartSummary,
} from '../utils/menuLogic';

interface CartState {
  shawarmaLines: CartShawarmaLine[];
  drinkLines: CartDrinkLine[];
  phone: string;
  comment: string;
  fulfillment: FulfillmentMethod;
  readyMinutes: ReadyTimeMinutes;
  submittedOrder: SubmittedOrder | null;
}

interface CartActions {
  addShawarma: (
    item: ShawarmaItem,
    quantity: number,
    addons: AddonItem[],
    removedIngredients: string[],
  ) => void;
  updateShawarmaQty: (key: string, delta: number) => void;
  toggleDrinkQty: (drink: DrinkItem, delta: number) => void;
  setPhone: (phone: string) => void;
  setComment: (comment: string) => void;
  setFulfillment: (method: FulfillmentMethod) => void;
  setReadyMinutes: (minutes: ReadyTimeMinutes) => void;
  completeOrderSubmission: (serverOrder?: {
    orderNumber: number;
    requestedWaitMinutes: ReadyTimeMinutes;
    totalPriceRub: number;
    status?: SubmittedOrder['status'];
    source?: SubmittedOrder['source'];
  }) => void;
  resetSubmittedOrder: () => void;
  clearCart: () => void;
}

interface CartContextValue {
  state: CartState;
  actions: CartActions;
  meta: CartSummary;
}

const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({
  children,
  defaultWaitMinutes = 15,
}: {
  children: ReactNode;
  defaultWaitMinutes?: ReadyTimeMinutes;
}) {
  const [shawarmaLines, setShawarmaLines] = useState<CartShawarmaLine[]>([]);
  const [drinkLines, setDrinkLines] = useState<CartDrinkLine[]>([]);
  const [phone, setPhone] = useState('');
  const [comment, setComment] = useState('');
  const [fulfillment, setFulfillment] = useState<FulfillmentMethod>('pickup');
  const [readyMinutes, setReadyMinutes] = useState<ReadyTimeMinutes>(defaultWaitMinutes);
  const [submittedOrder, setSubmittedOrder] = useState<SubmittedOrder | null>(null);
  const [orderCounter, setOrderCounter] = useState(104);

  useEffect(() => {
    setReadyMinutes(defaultWaitMinutes);
  }, [defaultWaitMinutes]);

  const addShawarma = useCallback(
    (
      item: ShawarmaItem,
      quantity: number,
      addons: AddonItem[],
      removedIngredients: string[],
    ) => {
      const safeQty = Math.max(1, quantity);
      const key = buildCartItemKey(
        item.id,
        addons.map((a) => a.id),
        removedIngredients,
      );

      setShawarmaLines((prev) => {
        const existingIndex = prev.findIndex((line) => line.key === key);
        if (existingIndex === -1) {
          return [
            ...prev,
            {
              key,
              item,
              quantity: safeQty,
              addons: [...addons],
              removedIngredients: [...removedIngredients],
            },
          ];
        }
        return prev.map((line, index) =>
          index === existingIndex ? { ...line, quantity: line.quantity + safeQty } : line,
        );
      });
    },
    [],
  );

  const updateShawarmaQty = useCallback((key: string, delta: number) => {
    setShawarmaLines((prev) =>
      prev
        .map((line) =>
          line.key === key ? { ...line, quantity: line.quantity + delta } : line,
        )
        .filter((line) => line.quantity > 0),
    );
  }, []);

  const toggleDrinkQty = useCallback((drink: DrinkItem, delta: number) => {
    setDrinkLines((prev) => {
      const existing = prev.find((line) => line.drink.id === drink.id);
      if (!existing) {
        if (delta <= 0) return prev;
        return [...prev, { drink, quantity: delta }];
      }
      return prev
        .map((line) =>
          line.drink.id === drink.id
            ? { ...line, quantity: line.quantity + delta }
            : line,
        )
        .filter((line) => line.quantity > 0);
    });
  }, []);

  const summary = calculateCartSummary(shawarmaLines, drinkLines);

  const completeOrderSubmission = useCallback(
    (serverOrder?: {
      orderNumber: number;
      requestedWaitMinutes: ReadyTimeMinutes;
      totalPriceRub: number;
      status?: SubmittedOrder['status'];
      source?: SubmittedOrder['source'];
    }) => {
      if (summary.totalItemsCount === 0) return;

      const linesSummary = [
        ...shawarmaLines.map((line) => {
          const addonText =
            line.addons.length > 0 ? ` (+ ${line.addons.map((a) => a.name).join(', ')})` : '';
          const removedText =
            line.removedIngredients.length > 0
              ? ` [${line.removedIngredients.join(', ')}]`
              : '';
          return `${line.item.name} ×${line.quantity}${addonText}${removedText}`;
        }),
        ...drinkLines.map((line) => `${line.drink.name} ×${line.quantity}`),
      ];

      setSubmittedOrder({
        orderNumber: serverOrder?.orderNumber ?? orderCounter,
        phone: formatPhoneDisplay(phone),
        fulfillment,
        readyMinutes: serverOrder?.requestedWaitMinutes ?? readyMinutes,
        totalPriceRub: serverOrder?.totalPriceRub ?? summary.totalPriceRub,
        totalItemsCount: summary.totalItemsCount,
        linesSummary,
        comment: comment.trim(),
        status: serverOrder?.status ?? 'pending',
        source: serverOrder?.source,
      });

      if (!serverOrder) {
        setOrderCounter((n) => n + 1);
      }
      setShawarmaLines([]);
      setDrinkLines([]);
      setComment('');
    },
    [comment, drinkLines, fulfillment, orderCounter, phone, readyMinutes, shawarmaLines, summary],
  );

  const resetSubmittedOrder = useCallback(() => {
    setSubmittedOrder(null);
  }, []);

  const clearCart = useCallback(() => {
    setShawarmaLines([]);
    setDrinkLines([]);
  }, []);

  return (
    <CartContext
      value={{
        state: {
          shawarmaLines,
          drinkLines,
          phone,
          comment,
          fulfillment,
          readyMinutes,
          submittedOrder,
        },
        actions: {
          addShawarma,
          updateShawarmaQty,
          toggleDrinkQty,
          setPhone,
          setComment,
          setFulfillment,
          setReadyMinutes,
          completeOrderSubmission,
          resetSubmittedOrder,
          clearCart,
        },
        meta: summary,
      }}
    >
      {children}
    </CartContext>
  );
}

export function useCart(): CartContextValue {
  const ctx = use(CartContext);
  if (!ctx) {
    throw new Error('useCart must be used within CartProvider');
  }
  return ctx;
}
