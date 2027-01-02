const { withSettingsGradle } = require('expo/config-plugins');

const START = '// @chargeshare-short-cmake-start';
const END = '// @chargeshare-short-cmake-end';
const block = `${START}
// Keep generated Android native paths within Windows' legacy path limit.
if (System.getProperty('os.name').toLowerCase(java.util.Locale.ROOT).contains('windows')) {
  gradle.beforeProject { project ->
    def shortNames = ['app': 'a', 'react-native-screens': 's', 'react-native-worklets': 'w',
      'react-native-reanimated': 'r', 'expo-modules-core': 'e', 'react-native-gesture-handler': 'g']
    if (shortNames.containsKey(project.name)) {
      project.afterEvaluate {
        def android = project.extensions.findByName('android')
        if (android == null) throw new GradleException("Android extension missing for \${project.path}")
        android.externalNativeBuild.cmake.buildStagingDirectory = new File(project.rootProject.rootDir,
          "../../../.c/\${shortNames[project.name]}").canonicalFile
        if (project.name == 'app') {
          def args = android.defaultConfig.externalNativeBuild.cmake.arguments
          if (!args.contains('-DCMAKE_OBJECT_PATH_MAX=240')) args.add('-DCMAKE_OBJECT_PATH_MAX=240')
        }
      }
    }
  }
}
${END}`;

function patchBuildGradle(contents) {
  const start = contents.indexOf(START);
  const end = contents.indexOf(END);
  if ((start === -1) !== (end === -1) || (start !== -1 && end < start)) {
    throw new Error('ChargeShare CMake staging markers are malformed');
  }
  if (start !== -1) return contents.slice(0, start) + block + contents.slice(end + END.length);
  return `${contents.trimEnd()}\n\n${block}\n`;
}

const withShortCmakeStaging = (config) => withSettingsGradle(config, (mod) => {
  if (mod.modResults.language !== 'groovy') {
    throw new Error('ChargeShare short CMake staging requires a Groovy settings.gradle');
  }
  mod.modResults.contents = patchBuildGradle(mod.modResults.contents);
  return mod;
});

module.exports = withShortCmakeStaging;
module.exports.patchBuildGradle = patchBuildGradle;
