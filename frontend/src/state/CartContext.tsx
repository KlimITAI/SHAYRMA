import { createContext, use, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type {
  AddonItem,
  CartDrinkLine,
  CartShawarmaLine,
  DrinkItem,
  FulfillmentMethod,
  PaymentMethod,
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

function makeCheckoutKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `ord-${crypto.randomUUID()}`;
  }
  return `ord-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

interface CartState {
  shawarmaLines: CartShawarmaLine[];
  drinkLines: CartDrinkLine[];
  customerName: string;
  phone: string;
  comment: string;
  fulfillment: FulfillmentMethod;
  paymentMethod: PaymentMethod;
  readyMinutes: ReadyTimeMinutes;
  checkoutIdempotencyKey: string;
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
  replaceCartFromRepeat: (shawarmaLines: CartShawarmaLine[], drinkLines: CartDrinkLine[]) => void;
  applyProfileDefaults: (profile: { customerName?: string; phone?: string }) => void;
  setCustomerName: (name: string) => void;
  setPhone: (phone: string) => void;
  setComment: (comment: string) => void;
  setFulfillment: (method: FulfillmentMethod) => void;
  setPaymentMethod: (method: PaymentMethod) => void;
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
  const [customerName, setCustomerNameState] = useState('');
  const [phone, setPhoneState] = useState('');
  const [comment, setCommentState] = useState('');
  const [fulfillment, setFulfillmentState] = useState<FulfillmentMethod>('pickup');
  const [paymentMethod, setPaymentMethodState] = useState<PaymentMethod>('cash');
  const [readyMinutes, setReadyMinutesState] = useState<ReadyTimeMinutes>(defaultWaitMinutes);
  const [checkoutIdempotencyKey, setCheckoutIdempotencyKey] = useState<string>(() => makeCheckoutKey());
  const [submittedOrder, setSubmittedOrder] = useState<SubmittedOrder | null>(null);
  const [orderCounter, setOrderCounter] = useState(104);
  const nameDirtyRef = useRef(false);
  const phoneDirtyRef = useRef(false);

  useEffect(() => {
    setReadyMinutesState(defaultWaitMinutes);
  }, [defaultWaitMinutes]);

  const rotateIdempotencyKey = useCallback(() => {
    setCheckoutIdempotencyKey(makeCheckoutKey());
  }, []);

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
      rotateIdempotencyKey();
    },
    [rotateIdempotencyKey],
  );

  const updateShawarmaQty = useCallback(
    (key: string, delta: number) => {
      setShawarmaLines((prev) =>
        prev
          .map((line) =>
            line.key === key ? { ...line, quantity: line.quantity + delta } : line,
          )
          .filter((line) => line.quantity > 0),
      );
      rotateIdempotencyKey();
    },
    [rotateIdempotencyKey],
  );

  const toggleDrinkQty = useCallback(
    (drink: DrinkItem, delta: number) => {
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
      rotateIdempotencyKey();
    },
    [rotateIdempotencyKey],
  );

  const setCustomerName = useCallback(
    (nextName: string) => {
      nameDirtyRef.current = true;
      setCustomerNameState(nextName);
      rotateIdempotencyKey();
    },
    [rotateIdempotencyKey],
  );

  const setPhone = useCallback(
    (nextPhone: string) => {
      phoneDirtyRef.current = true;
      setPhoneState(nextPhone);
      rotateIdempotencyKey();
    },
    [rotateIdempotencyKey],
  );

  const applyProfileDefaults = useCallback(
    (profile: { customerName?: string; phone?: string }) => {
      if (!nameDirtyRef.current && profile.customerName) {
        setCustomerNameState((prev) => prev || profile.customerName || '');
      }
      if (!phoneDirtyRef.current && profile.phone) {
        setPhoneState((prev) => prev || profile.phone || '');
      }
    },
    [],
  );

  const replaceCartFromRepeat = useCallback(
    (nextShawarmaLines: CartShawarmaLine[], nextDrinkLines: CartDrinkLine[]) => {
      setShawarmaLines(nextShawarmaLines);
      setDrinkLines(nextDrinkLines);
      rotateIdempotencyKey();
    },
    [rotateIdempotencyKey],
  );

  const setComment = useCallback(
    (nextComment: string) => {
      setCommentState(nextComment);
      rotateIdempotencyKey();
    },
    [rotateIdempotencyKey],
  );

  const setFulfillment = useCallback(
    (nextMethod: FulfillmentMethod) => {
      setFulfillmentState(nextMethod);
      rotateIdempotencyKey();
    },
    [rotateIdempotencyKey],
  );

  const setPaymentMethod = useCallback(
    (nextPay: PaymentMethod) => {
      setPaymentMethodState(nextPay);
      rotateIdempotencyKey();
    },
    [rotateIdempotencyKey],
  );

  const setReadyMinutes = useCallback(
    (nextMinutes: ReadyTimeMinutes) => {
      setReadyMinutesState(nextMinutes);
      rotateIdempotencyKey();
    },
    [rotateIdempotencyKey],
  );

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
      setCommentState('');
      rotateIdempotencyKey();
    },
    [
      comment,
      drinkLines,
      fulfillment,
      orderCounter,
      phone,
      readyMinutes,
      rotateIdempotencyKey,
      shawarmaLines,
      summary,
    ],
  );

  const resetSubmittedOrder = useCallback(() => {
    setSubmittedOrder(null);
  }, []);

  const clearCart = useCallback(() => {
    setShawarmaLines([]);
    setDrinkLines([]);
    rotateIdempotencyKey();
  }, [rotateIdempotencyKey]);

  return (
      <CartContext
        value={{
          state: {
            shawarmaLines,
            drinkLines,
            customerName,
            phone,
            comment,
            fulfillment,
            paymentMethod,
            readyMinutes,
            checkoutIdempotencyKey,
            submittedOrder,
          },
          actions: {
            addShawarma,
            updateShawarmaQty,
            toggleDrinkQty,
            replaceCartFromRepeat,
            applyProfileDefaults,
            setCustomerName,
            setPhone,
            setComment,
            setFulfillment,
            setPaymentMethod,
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
