"use server";

import { revalidatePath } from "next/cache";

import { requireSession } from "@/lib/auth";
import { storePath } from "@/lib/constants";
import { isShopManager } from "@/lib/members";
import { getCommerce } from "@/lib/data";
import { DataError } from "@/lib/errors";
import { showIpsPayment, showStockTracking } from "@/lib/features";
import { parseProductCsv } from "@/lib/csv";
import { MAX_PRODUCT_IMAGES } from "@/lib/data/images";
import { storeImage } from "@/lib/media";
import { slugify } from "@/lib/text";
import { fieldErrors, organizationSchema, productFormSchema, toProductInput } from "@/lib/validators";

export type FormState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  ok?: boolean;
  message?: string;
};

function text(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

const KEEP_IMAGE_PREFIX = "keep:";

async function collectProductImages(organizationId: string, formData: FormData, owned: Set<string>) {
  const dropped = new Set(formData.getAll("dropImage").filter((value): value is string => typeof value === "string"));
  const files = formData.getAll("images").filter((value): value is File => value instanceof File && value.size > 0);
  const order = formData.getAll("imageOrder").filter((value): value is string => typeof value === "string");
  const planned: Array<{ kind: "keep"; url: string } | { kind: "new"; file: File }> = [];

  if (order.length > 0) {
    let fileIndex = 0;
    for (const token of order) {
      if (token === "new") {
        const file = files[fileIndex++];
        if (file) planned.push({ kind: "new", file });
        continue;
      }
      if (token.startsWith(KEEP_IMAGE_PREFIX)) {
        const url = token.slice(KEEP_IMAGE_PREFIX.length);
        if (owned.has(url) && !dropped.has(url)) planned.push({ kind: "keep", url });
      }
    }
    while (fileIndex < files.length && planned.length < MAX_PRODUCT_IMAGES) {
      const file = files[fileIndex++];
      if (file) planned.push({ kind: "new", file });
    }
  } else {
    for (const value of formData.getAll("keepImage")) {
      if (typeof value === "string" && owned.has(value) && !dropped.has(value)) {
        planned.push({ kind: "keep", url: value });
      }
    }
    for (const file of files) planned.push({ kind: "new", file });
  }

  if (planned.length > MAX_PRODUCT_IMAGES) {
    return { error: "Proizvod može imati najviše 6 slika." };
  }

  const imageUrls: string[] = [];
  for (const item of planned) {
    if (item.kind === "keep") {
      imageUrls.push(item.url);
      continue;
    }
    const stored = await storeImage(organizationId, item.file);
    if (stored) imageUrls.push(stored);
  }
  return { imageUrl: imageUrls[0] ?? null, imageUrls };
}

export async function saveProductAction(formData: FormData): Promise<FormState & { id?: string }> {
  const session = await requireSession();
  const productId = text(formData, "id");
  const existing = productId ? await getCommerce().getProduct(session.organization.id, productId) : null;
  const trackStock = showStockTracking && session.organization.trackStock === true;
  const parsed = productFormSchema.safeParse({
    name: text(formData, "name"),
    sku: text(formData, "sku"),
    description: text(formData, "description"),
    categoryId: text(formData, "categoryId"),
    newCategory: text(formData, "newCategory"),
    unit: text(formData, "unit"),
    price: text(formData, "price"),
    salePrice: text(formData, "salePrice"),
    minQuantity: text(formData, "minQuantity"),
    stockQuantity: trackStock ? text(formData, "stockQuantity") : "0",
    active: text(formData, "active") === "true",
  });
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Proverite podatke o proizvodu.",
      fieldErrors: fieldErrors(parsed.error),
    };
  }

  try {
    const owned = new Set(existing?.imageUrls ?? []);
    if (existing?.imageUrl) owned.add(existing.imageUrl);
    const images = await collectProductImages(session.organization.id, formData, owned);
    if ("error" in images) return { error: images.error };
    const { imageUrl, imageUrls } = images;
    const input = toProductInput(parsed.data, imageUrl);
    input.salePricePara = existing?.salePricePara ?? null;
    input.stockQuantity = existing?.stockQuantity ?? 0;
    if (imageUrls !== undefined) input.imageUrls = imageUrls;
    const product = productId
      ? await getCommerce().updateProduct(session.organization.id, productId, input)
      : await getCommerce().createProduct(session.organization.id, input);
    if (!product) return { error: "Proizvod nije pronađen." };
    revalidatePath("/products");
    revalidatePath(`/products/${product.id}`);
    revalidatePath(storePath(session.organization.slug));
    return { ok: true, id: product.id, message: "Proizvod je sačuvan." };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Čuvanje nije uspelo." };
  }
}

export async function setProductActiveAction(productId: string, active: boolean) {
  const session = await requireSession();
  const product = await getCommerce().getProduct(session.organization.id, productId);
  if (!product) return { ok: false, error: "Proizvod nije pronađen." };
  await getCommerce().updateProduct(session.organization.id, productId, {
    name: product.name,
    sku: product.sku,
    description: product.description,
    categoryId: product.categoryId,
    newCategory: "",
    unit: product.unit,
    pricePara: product.pricePara,
    salePricePara: product.salePricePara,
    minQuantity: product.minQuantity,
    stockQuantity: product.stockQuantity,
    active,
  });
  revalidatePath("/products");
  revalidatePath(storePath(session.organization.slug));
  return { ok: true };
}

export async function importProductsAction(csvText: string): Promise<FormState & { created?: number }> {
  const session = await requireSession();
  const parsed = parseProductCsv(csvText);
  if (parsed.rows.length === 0) {
    return {
      error: parsed.errors[0]?.message ?? "Nijedan proizvod nije prepoznat.",
    };
  }
  const result = await getCommerce().importProducts(session.organization.id, parsed.rows);
  revalidatePath("/products");
  revalidatePath(storePath(session.organization.slug));
  const skipped = [...parsed.errors, ...result.errors];
  return {
    ok: true,
    created: result.created,
    message:
      skipped.length > 0
        ? `Uvezeno je ${result.created} proizvoda. Preskočeno redova: ${skipped.length}.`
        : `Uvezeno je ${result.created} proizvoda.`,
  };
}

export async function updateSettingsAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requireSession();
  if (!isShopManager(session.role)) {
    return { error: "Samo vlasnik i admin mogu da menjaju podešavanja." };
  }
  const parsed = organizationSchema.omit({ logoUrl: true }).safeParse({
    name: text(formData, "name"),
    slug: slugify(text(formData, "slug")),
    email: text(formData, "email"),
    notificationEmail: text(formData, "notificationEmail"),
    phone: text(formData, "phone"),
    address: text(formData, "address"),
    city: text(formData, "city"),
    pib: text(formData, "pib"),
    mb: text(formData, "mb"),
    brandColor: text(formData, "brandColor"),
    description: text(formData, "description"),
    trade: text(formData, "trade"),
    audience: text(formData, "audience"),
    ipsAccount: showIpsPayment ? text(formData, "ipsAccount") : session.organization.ipsAccount,
  });
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Proverite podešavanja.",
      fieldErrors: fieldErrors(parsed.error),
    };
  }
  const ipsEnabled = showIpsPayment ? formData.get("ipsEnabled") === "on" : session.organization.ipsEnabled === true;
  if (ipsEnabled && !parsed.data.ipsAccount) {
    return {
      error: "IPS plaćanje je uključeno, a račun nije unet.",
      fieldErrors: {
        ipsAccount: "IPS plaćanje je uključeno, a račun nije unet. Kupac tu opciju ne dobija dok račun nije ispravan.",
      },
    };
  }

  let logoUrl = session.organization.logoUrl;
  if (formData.get("removeLogo") === "on") logoUrl = null;
  let coverUrl = session.organization.coverUrl;
  if (formData.get("removeCover") === "on") coverUrl = null;
  const brandColor = formData.get("clearBrandColor") === "on" ? null : parsed.data.brandColor || null;
  const logo = formData.get("logo");
  const cover = formData.get("cover");
  try {
    if (logo instanceof File && logo.size > 0) {
      logoUrl = await storeImage(session.organization.id, logo);
    }
    if (cover instanceof File && cover.size > 0) {
      coverUrl = await storeImage(session.organization.id, cover);
    }
    const submittedKey = text(formData, "efakturaApiKey").trim();
    if (submittedKey && (submittedKey.length > 200 || /\s/.test(submittedKey))) {
      return { error: "API ključ nije ispravan." };
    }
    const stored = await getCommerce().getOrganization(session.organization.id);
    await getCommerce().updateOrganization(session.organization.id, {
      ...parsed.data,
      logoUrl,
      brandColor,
      coverUrl,
      trackStock: showStockTracking ? formData.get("trackStock") === "on" : session.organization.trackStock === true,
      publicStore: session.organization.publicStore !== false,
      efakturaApiKey: submittedKey || stored?.efakturaApiKey || "",
      efakturaEnabled: false,
      efakturaEnvironment: "demo",
      ipsAccount: parsed.data.ipsAccount,
      ipsEnabled,
    });
  } catch (error) {
    if (error instanceof DataError) {
      return { error: error.message, fieldErrors: { slug: error.message } };
    }
    if (error instanceof Error) return { error: error.message };
    throw error;
  }

  revalidatePath("/settings");
  revalidatePath("/products");
  revalidatePath("/dashboard");
  revalidatePath("/orders");
  revalidatePath("/marketplace");
  revalidatePath(storePath(session.organization.slug));
  revalidatePath(storePath(parsed.data.slug));
  return { ok: true, message: "Podešavanja su sačuvana." };
}
