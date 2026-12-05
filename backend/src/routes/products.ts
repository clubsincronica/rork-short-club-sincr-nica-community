import { Router } from 'express';
import { productQueries } from '../models/database-sqljs';
import { authenticateJWT } from '../middleware/security';
import { isPublicImageUrl, storedImageBytes, requestOrigin, absoluteImageUrl } from '../services/image-url';
import { externalizeImageList } from '../services/cloudinary';

const router = Router();

/**
 * Convierte las rutas de imagen relativas (`/api/products/:id/image/:index`)
 * en URLs absolutas usando el origen de la petición. Así el listado funciona
 * aunque no haya `API_BASE_URL` configurado en el hosting.
 */
function withAbsoluteImages(req: any, products: any[]): any[] {
    const origin = requestOrigin(req);
    if (!origin) return products;
    return products.map((product) => {
        if (!product || !Array.isArray(product.images)) return product;
        return {
            ...product,
            images: product.images.map((img: string) => absoluteImageUrl(origin, img)),
        };
    });
}

// Get all products
router.get('/', async (req, res) => {
    try {
        const products = await productQueries.getProducts();
        res.json(withAbsoluteImages(req, products));
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

// Get products by provider
router.get('/provider/:userId', async (req, res) => {
    try {
        const products = await productQueries.getProductsByProvider(parseInt(req.params.userId));
        res.json(withAbsoluteImages(req, products));
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

// Get product by ID
router.get('/:id', async (req, res) => {
    try {
        const product = await productQueries.getProductById(parseInt(req.params.id));
        if (!product) {
            return res.status(404).json({ error: 'Product not found' });
        }
        res.json(withAbsoluteImages(req, [product])[0]);
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

// Get one image of a product (`images` is an array that may hold data-URIs).
// The list endpoint rewrites those entries to URLs pointing here.
router.get('/:id/image/:index', async (req, res) => {
    try {
        const id = parseInt(req.params.id);
        const index = parseInt(req.params.index);
        if (!Number.isInteger(id) || id < 1 || !Number.isInteger(index) || index < 0) {
            return res.status(400).json({ error: 'Invalid product id or image index' });
        }

        const images = await productQueries.getImages(id);
        const stored = images[index];
        if (!stored) return res.status(404).json({ error: 'Product has no image at that index' });

        if (isPublicImageUrl(stored)) {
            return res.redirect(302, stored);
        }

        const decoded = storedImageBytes(stored);
        if (!decoded) return res.status(404).json({ error: 'Stored image is not valid' });

        res.set('Content-Type', decoded.mime);
        res.set('Cache-Control', 'public, max-age=86400');
        res.set('Content-Length', String(decoded.buffer.length));
        return res.send(decoded.buffer);
    } catch (error: any) {
        console.error('Error serving product image:', error);
        res.status(500).json({ error: 'Failed to serve image' });
    }
});

// Create product
router.post('/', authenticateJWT, async (req: any, res) => {
    try {
        const payload: any = {
            ...req.body,
            providerId: req.user.userId
        };
        // Las fotos van al CDN de Cloudinary (si está configurado): la base
        // guarda sólo las URLs y las imágenes NO salen de Neon (DNR 87/DNR 92).
        if (Array.isArray(payload.images)) {
            payload.images = await externalizeImageList(payload.images, {
                kind: 'product',
                folder: 'club/products'
            });
        }
        const result = await productQueries.createProduct(payload);
        res.status(201).json({ id: result.lastID, message: 'Product created successfully' });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

// Update product
router.put('/:id', authenticateJWT, async (req: any, res) => {
    try {
        const id = parseInt(req.params.id);

        // IDOR Check
        const product = await productQueries.getProductById(id);
        if (!product) return res.status(404).json({ error: 'Product not found' });
        if (product.provider_id !== req.user.userId && req.user.role !== 'admin') {
            return res.status(403).json({ error: 'Forbidden: You do not own this product' });
        }

        const payload: any = { ...req.body };
        // Fotos nuevas ⇒ al CDN de Cloudinary (si está configurado).
        if (Array.isArray(payload.images)) {
            payload.images = await externalizeImageList(payload.images, {
                kind: 'product',
                folder: 'club/products'
            });
        }

        await productQueries.updateProduct(id, payload);
        res.json({ message: 'Product updated successfully' });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

// Delete product
router.delete('/:id', authenticateJWT, async (req: any, res) => {
    try {
        const id = parseInt(req.params.id);

        // IDOR Check
        const product = await productQueries.getProductById(id);
        if (!product) return res.status(404).json({ error: 'Product not found' });
        if (product.provider_id !== req.user.userId && req.user.role !== 'admin') {
            return res.status(403).json({ error: 'Forbidden: You do not own this product' });
        }

        await productQueries.deleteProduct(id);
        res.json({ message: 'Product deleted successfully' });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

export default router;
