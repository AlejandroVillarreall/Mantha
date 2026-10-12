import { Centavos } from '../common/dinero';

/** Vista del menú lista para el bot: precios en centavos, grupos y extras ya resueltos por producto. */
export interface GrupoCatalogo {
  clave: string;
  nombre: string;
  obligatorio: boolean;
  opciones: string[];
}

export interface ExtraCatalogo {
  nombre: string;
  precio: Centavos;
  porConfirmar: boolean;
}

export interface ProductoCatalogo {
  id: string;
  nombre: string;
  descripcion: string | null;
  precio: Centavos;
  categoria: string;
  porConfirmar: boolean;
  grupos: GrupoCatalogo[];
  /** Extras que se le pueden agregar (los permitidos del producto o, si es rollo, los de rollos). */
  extras: ExtraCatalogo[];
}

export interface CategoriaCatalogo {
  nombre: string;
  esRollo: boolean;
  productos: ProductoCatalogo[];
}

export interface Catalogo {
  categorias: CategoriaCatalogo[];
  productos: ProductoCatalogo[];
}
