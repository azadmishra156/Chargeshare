// eslint-disable-next-line @typescript-eslint/no-require-imports
const { patchBuildGradle } = require('../../plugins/with-short-cmake-staging') as {
  patchBuildGradle: (contents: string) => string;
};

describe('Android short CMake staging config plugin', () => {
  it('adds Windows-only staging for affected modules and remains idempotent', () => {
    const original = 'apply plugin: "com.facebook.react.rootproject"\n';
    const result = patchBuildGradle(original);
    expect(result).toContain(original.trim());
    expect(result).toContain("contains('windows')");
    expect(result).toContain("'react-native-worklets': 'w'");
    expect(result).toContain("'react-native-screens': 's'");
    expect(result).toContain("'react-native-reanimated': 'r'");
    expect(result).toContain("'react-native-gesture-handler': 'g'");
    expect(result).toContain("'expo-modules-core': 'e'");
    expect(result).toContain('-DCMAKE_OBJECT_PATH_MAX=240');
    expect(patchBuildGradle(result)).toBe(result);
  });

  it('refuses to overwrite a partial generated block', () => {
    expect(() => patchBuildGradle('// @chargeshare-short-cmake-start\n')).toThrow('markers are malformed');
  });
});
