import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  collection,
  query,
  where,
  limit,
  deleteDoc,
  writeBatch,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}

// Validation constants synchronized verbatim with firebase-blueprint.json
const ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const DISPLAY_NAME_MAX = 80;
const PHOTO_URL_MAX = 500;
const EMAIL_MAX = 160;
const APP_NAME_MAX = 120;
const APP_SLUG_MAX = 140;

function sanitizeId(raw: string, fallbackPrefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  return ID_REGEX.test(cleaned) ? cleaned : `${fallbackPrefix}-${Date.now()}`;
}

export async function signInWithFirebaseGoogle(): Promise<{
  firebaseUser: FirebaseUser;
  idToken: string;
}> {
  const cred = await signInWithPopup(auth, googleProvider);
  const idToken = await cred.user.getIdToken();
  return { firebaseUser: cred.user, idToken };
}

export async function signOutFirebase(): Promise<void> {
  if (auth.currentUser) {
    await signOut(auth);
  }
}

export function subscribeFirebaseAuth(
  cb: (user: FirebaseUser | null) => void,
): () => void {
  return onAuthStateChanged(auth, cb);
}

export async function syncUserProfileToFirestore(fbUser: FirebaseUser): Promise<void> {
  if (!fbUser.uid || !fbUser.emailVerified || !fbUser.email) return;
  const uid = sanitizeId(fbUser.uid, 'usr');
  const displayName = (fbUser.displayName || fbUser.email.split('@')[0] || 'User')
    .trim()
    .slice(0, DISPLAY_NAME_MAX) || 'User';
  const photoUrl = (fbUser.photoURL || '').trim().slice(0, PHOTO_URL_MAX);
  const email = fbUser.email.trim().toLowerCase().slice(0, EMAIL_MAX);

  const publicRef = doc(db, 'users', uid);
  const privateRef = doc(db, 'users', uid, 'private', 'profile');

  try {
    const existingPublic = await getDoc(publicRef);
    const existingPrivate = await getDoc(privateRef);
    const batch = writeBatch(db);

    if (!existingPublic.exists()) {
      batch.set(publicRef, {
        uid,
        displayName,
        photoUrl,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const prev = existingPublic.data();
      if (prev.displayName !== displayName || prev.photoUrl !== photoUrl) {
        batch.update(publicRef, {
          displayName,
          photoUrl,
          updatedAt: serverTimestamp(),
        });
      }
    }

    if (!existingPrivate.exists()) {
      batch.set(privateRef, {
        uid,
        email,
        role: 'user',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const prevPriv = existingPrivate.data();
      if (prevPriv.email !== email) {
        batch.update(privateRef, {
          email,
          updatedAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }
}

export async function syncFavoriteToFirestore(params: {
  appId: string;
  appName: string;
  appSlug: string;
  listType: 'favorite' | 'wishlist';
  saved: boolean;
}): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;

  const uid = sanitizeId(fbUser.uid, 'usr');
  const appId = sanitizeId(params.appId, 'app');
  const appSlug = sanitizeId(params.appSlug || params.appId, 'app').slice(0, APP_SLUG_MAX);
  const appName = (params.appName || 'App').trim().slice(0, APP_NAME_MAX) || 'App';
  const favPath = `users/${uid}/favorites/${appId}`;
  const favRef = doc(db, 'users', uid, 'favorites', appId);

  try {
    if (!params.saved) {
      await deleteDoc(favRef);
      return;
    }

    const userDocRef = doc(db, 'users', uid);
    const userDoc = await getDoc(userDocRef);
    if (!userDoc.exists()) {
      await syncUserProfileToFirestore(fbUser);
    }

    const existingFav = await getDoc(favRef);
    if (!existingFav.exists()) {
      await setDoc(favRef, {
        uid,
        appId,
        appName,
        appSlug,
        listType: params.listType,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(favRef, {
        appName,
        appSlug,
        listType: params.listType,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, params.saved ? OperationType.WRITE : OperationType.DELETE, favPath);
  }
}

export async function fetchUserFirestoreFavorites(): Promise<
  Array<{ appId: string; appName: string; appSlug: string; listType: 'favorite' | 'wishlist' }>
> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return [];
  const uid = sanitizeId(fbUser.uid, 'usr');
  const listPath = `users/${uid}/favorites`;
  try {
    const q = query(
      collection(db, listPath),
      where('uid', '==', uid),
      limit(50),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        appId: String(data.appId || d.id),
        appName: String(data.appName || ''),
        appSlug: String(data.appSlug || ''),
        listType: data.listType === 'wishlist' ? 'wishlist' : 'favorite',
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, listPath);
  }
}
